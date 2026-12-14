const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

process.env.DISABLE_RATE_LIMIT = '1';
process.env.CORS_ORIGIN = 'http://localhost:5173';

const app = require('../app');
const { pool, execute, testConnection } = require('../db');
const { ensureSchema } = require('../db/migrate');
const { seedIfEmpty } = require('../db/seed');
const { isValidEmail } = require('../utils/helpers');
const { createRateLimiter } = require('../middleware/rateLimit');

let server;
let baseUrl;
let dbReady = false;

async function req(p, { method = 'GET', token, body, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  if (body && !(body instanceof FormData)) {
    reqHeaders['Content-Type'] = 'application/json';
  }
  const res = await fetch(baseUrl + p, {
    method,
    headers: reqHeaders,
    body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, headers: res.headers };
}

before(async () => {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;

  dbReady = await testConnection();
  if (dbReady) {
    await ensureSchema();
    await seedIfEmpty();
  }
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

describe('Security, Validation & Middleware Tests', () => {
  it('validates email format properly', () => {
    assert.equal(isValidEmail('user@example.com'), true);
    assert.equal(isValidEmail('invalid-email'), false);
    assert.equal(isValidEmail(''), false);
  });

  it('does not expose /uploads publicly', async () => {
    const res = await req('/uploads/.gitkeep');
    assert.equal(res.status, 404);
  });

  it('rejects disallowed CORS origins and allows configured origin', async () => {
    const blocked = await req('/api/health', { headers: { Origin: 'https://evil.example.com' } });
    assert.equal(blocked.status, 403);

    const allowed = await req('/api/health', { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  });

  it('rejects invalid registration input before hitting DB', async () => {
    const badRole = await req('/api/auth/register', {
      method: 'POST',
      body: { role: 'admin', full_name: 'A', email: 'a@b.com', password: 'password123' },
    });
    assert.equal(badRole.status, 400);

    const badEmail = await req('/api/auth/register', {
      method: 'POST',
      body: { role: 'seeker', full_name: 'A', email: 'bukan-email', password: 'password123' },
    });
    assert.equal(badEmail.status, 400);

    const shortPwd = await req('/api/auth/register', {
      method: 'POST',
      body: { role: 'seeker', full_name: 'A', email: 'a@b.com', password: '123' },
    });
    assert.equal(shortPwd.status, 400);
  });

  it('protects private endpoints when no token is provided', async () => {
    const endpoints = [
      ['/api/auth/password', 'PUT'],
      ['/api/cvs/cv1/download', 'GET'],
      ['/api/bookmarks', 'GET'],
      ['/api/notifications', 'GET'],
    ];
    for (const [ep, method] of endpoints) {
      const res = await req(ep, { method });
      assert.equal(res.status, 401, `${method} ${ep} should require auth`);
    }
  });

  it('enforces rate limiting after exceeding max requests', async () => {
    const prevFlag = process.env.DISABLE_RATE_LIMIT;
    delete process.env.DISABLE_RATE_LIMIT;
    try {
      const mini = express();
      mini.get('/ping', createRateLimiter({ windowMs: 60_000, max: 2 }), (req, res) => res.json({ ok: true }));
      const s = http.createServer(mini);
      await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve));
      const url = `http://127.0.0.1:${s.address().port}/ping`;
      try {
        assert.equal((await fetch(url)).status, 200);
        assert.equal((await fetch(url)).status, 200);
        const third = await fetch(url);
        assert.equal(third.status, 429);
        assert.ok(third.headers.get('retry-after'));
      } finally {
        await new Promise((resolve) => s.close(resolve));
      }
    } finally {
      process.env.DISABLE_RATE_LIMIT = prevFlag;
    }
  });
});

describe('Live MySQL Integration Tests', () => {
  it('supports auth, profile ERD fields, password change, pagination, bookmarks, CV upload/download auth & notifications', async (t) => {
    if (!dbReady) {
      t.skip('MySQL tidak aktif saat pengujian dijalankan');
      return;
    }

    // 1. Health
    const health = await req('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.db_connected, true);

    // 2. Register temporary seeker
    const email = `autotest_${Date.now()}@test.test`;
    const reg = await req('/api/auth/register', {
      method: 'POST',
      body: { role: 'seeker', full_name: 'Auto Tester', phone: '08111', email, password: 'password123' },
    });
    assert.equal(reg.status, 200);
    const token = reg.data.token;

    try {
      // 3. Update & verify full ERD seeker profile
      const upd = await req('/api/profile', {
        method: 'PUT',
        token,
        body: {
          full_name: 'Auto Tester Updated',
          phone: '08999',
          address: 'Yogyakarta',
          education: 'S1 Informatika',
          skills: 'React, Node.js, MySQL',
          summary: 'Ringkasan tes otomatis',
        },
      });
      assert.equal(upd.status, 200);
      const prof = await req('/api/profile', { token });
      assert.equal(prof.status, 200);
      assert.equal(prof.data.address, 'Yogyakarta');
      assert.equal(prof.data.education, 'S1 Informatika');
      assert.equal(prof.data.skills, 'React, Node.js, MySQL');

      // 4. Change password & re-login
      const chPwd = await req('/api/auth/password', {
        method: 'PUT',
        token,
        body: { current_password: 'password123', new_password: 'newpassword123' },
      });
      assert.equal(chPwd.status, 200);
      const loginNew = await req('/api/auth/login', {
        method: 'POST',
        body: { email, password: 'newpassword123' },
      });
      assert.equal(loginNew.status, 200);

      // 5. Paginated jobs search
      const page1 = await req('/api/jobs?page=1&limit=2', { token });
      assert.equal(page1.status, 200);
      assert.equal(page1.data.items.length, 2);
      assert.ok(page1.data.total >= 6);
      assert.ok(page1.data.total_pages >= 3);

      // 6. Bookmarks add / list / remove
      const bmAdd = await req('/api/bookmarks/j1', { method: 'POST', token });
      assert.equal(bmAdd.status, 200);
      const bmList = await req('/api/bookmarks', { token });
      assert.equal(bmList.status, 200);
      assert.ok(bmList.data.some((j) => j.id === 'j1'));
      const bmDel = await req('/api/bookmarks/j1', { method: 'DELETE', token });
      assert.equal(bmDel.status, 200);

      // 7. Reject invalid file type on CV upload (server-side fileFilter)
      const badForm = new FormData();
      badForm.append('file', new Blob(['hello'], { type: 'text/plain' }), 'malicious.txt');
      const badUpload = await req('/api/cvs', { method: 'POST', token, body: badForm });
      assert.equal(badUpload.status, 400);

      // 8. Unauthorized CV download blocked (other user's CV)
      const forbiddenDl = await req('/api/cvs/cv1/download', { token });
      assert.equal(forbiddenDl.status, 403);

      // 9. Notifications endpoint
      const notifRes = await req('/api/notifications', { token });
      assert.equal(notifRes.status, 200);
      assert.ok(Array.isArray(notifRes.data.items));
    } finally {
      await execute('DELETE FROM users WHERE email = ?', [email]);
    }
  });
});
