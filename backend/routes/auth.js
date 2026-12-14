const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { queryOne, execute, withTransaction } = require('../db');
const { asyncHandler, isValidEmail, getCompanyByUserId } = require('../utils/helpers');
const { JWT_SECRET, authMiddleware } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/rateLimit');

const router = express.Router();

const authLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  message: 'Terlalu banyak percobaan autentikasi. Coba lagi dalam 1 menit.',
});

router.post('/auth/register', authLimiter, asyncHandler(async (req, res) => {
  const { role, email, password, full_name, phone, company_name, industry, address } = req.body || {};
  if (!['seeker', 'company'].includes(role)) {
    return res.status(400).json({ message: 'Role akun tidak valid' });
  }
  if (!full_name || !String(full_name).trim()) {
    return res.status(400).json({ message: 'Nama lengkap wajib diisi' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ message: 'Format email tidak valid' });
  }
  if (!password || String(password).length < 8) {
    return res.status(400).json({ message: 'Password minimal 8 karakter' });
  }
  if (role === 'company' && (!company_name || !String(company_name).trim())) {
    return res.status(400).json({ message: 'Nama perusahaan wajib diisi' });
  }

  const normEmail = String(email).trim().toLowerCase();
  const exists = await queryOne('SELECT id FROM users WHERE email = ?', [normEmail]);
  if (exists) return res.status(400).json({ message: 'Email sudah terdaftar' });

  const user = {
    id: uuidv4(),
    role,
    email: normEmail,
    password_hash: bcrypt.hashSync(String(password), 10),
    full_name: String(full_name).trim(),
    phone: String(phone || '').trim(),
  };

  let company = null;
  await withTransaction(async (conn) => {
    await conn.execute(
      'INSERT INTO users (id, role, email, password_hash, full_name, phone) VALUES (?, ?, ?, ?, ?, ?)',
      [user.id, user.role, user.email, user.password_hash, user.full_name, user.phone]
    );
    if (role === 'company') {
      company = {
        id: uuidv4(),
        user_id: user.id,
        name: String(company_name).trim(),
        industry: String(industry || '').trim(),
        address: String(address || '').trim(),
        description: '',
        website: '',
        is_verified: false,
      };
      await conn.execute(
        'INSERT INTO companies (id, user_id, name, industry, address, description, website, is_verified) VALUES (?, ?, ?, ?, ?, ?, ?, 0)',
        [company.id, company.user_id, company.name, company.industry, company.address, company.description, company.website]
      );
    }
  });

  const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: '7d' });
  res.json({
    token,
    user: {
      id: user.id,
      role: user.role,
      email: user.email,
      full_name: user.full_name,
      phone: user.phone,
      company,
    },
  });
}));

router.post('/auth/login', authLimiter, asyncHandler(async (req, res) => {
  const { email, password } = req.body || {};
  if (!isValidEmail(email) || !password) {
    return res.status(400).json({ message: 'Email dan password wajib diisi dengan benar' });
  }
  const normEmail = String(email).trim().toLowerCase();
  const u = await queryOne(
    'SELECT id, role, email, password_hash, full_name, phone FROM users WHERE email = ?',
    [normEmail]
  );
  if (!u || !bcrypt.compareSync(String(password), u.password_hash)) {
    return res.status(400).json({ message: 'Email atau password salah' });
  }
  const company = u.role === 'company' ? await getCompanyByUserId(u.id) : null;
  const token = jwt.sign({ id: u.id }, JWT_SECRET, { expiresIn: '7d' });
  res.json({
    token,
    user: {
      id: u.id,
      role: u.role,
      email: u.email,
      full_name: u.full_name,
      phone: u.phone,
      company,
    },
  });
}));

router.get('/auth/me', authMiddleware, asyncHandler(async (req, res) => {
  const user = req.user;
  const company = user.role === 'company' ? await getCompanyByUserId(user.id) : null;
  res.json({
    id: user.id,
    role: user.role,
    email: user.email,
    full_name: user.full_name,
    phone: user.phone,
    company,
  });
}));

router.put('/auth/password', authMiddleware, authLimiter, asyncHandler(async (req, res) => {
  const { current_password, new_password } = req.body || {};
  if (!current_password || !new_password) {
    return res.status(400).json({ message: 'Password saat ini dan password baru wajib diisi' });
  }
  if (String(new_password).length < 8) {
    return res.status(400).json({ message: 'Password baru minimal 8 karakter' });
  }

  const row = await queryOne('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!row || !bcrypt.compareSync(String(current_password), row.password_hash)) {
    return res.status(400).json({ message: 'Password saat ini tidak sesuai' });
  }

  const nextHash = bcrypt.hashSync(String(new_password), 10);
  await execute('UPDATE users SET password_hash = ? WHERE id = ?', [nextHash, req.user.id]);
  res.json({ message: 'Password berhasil diperbarui' });
}));

router.get('/profile', authMiddleware, asyncHandler(async (req, res) => {
  const u = req.user;
  if (u.role === 'company') {
    const c = await getCompanyByUserId(u.id);
    return res.json({
      full_name: u.full_name,
      phone: u.phone,
      email: u.email,
      company_name: c?.name || '',
      industry: c?.industry || '',
      address: c?.address || '',
      description: c?.description || '',
      website: c?.website || '',
      is_verified: Boolean(c?.is_verified),
    });
  }
  res.json({
    full_name: u.full_name,
    phone: u.phone,
    email: u.email,
    address: u.address || '',
    education: u.education || '',
    skills: u.skills || '',
    summary: u.summary || '',
  });
}));

router.put('/profile', authMiddleware, asyncHandler(async (req, res) => {
  const u = req.user;
  const p = req.body || {};
  if (!p.full_name || !String(p.full_name).trim()) {
    return res.status(400).json({ message: 'Nama lengkap wajib diisi' });
  }
  if (u.role === 'company' && (!p.company_name || !String(p.company_name).trim())) {
    return res.status(400).json({ message: 'Nama perusahaan wajib diisi' });
  }

  await withTransaction(async (conn) => {
    if (u.role === 'company') {
      await conn.execute('UPDATE users SET full_name = ?, phone = ? WHERE id = ?', [
        String(p.full_name).trim(),
        String(p.phone || '').trim(),
        u.id,
      ]);
      await conn.execute(
        'UPDATE companies SET name = ?, industry = ?, address = ?, description = ?, website = ? WHERE user_id = ?',
        [
          String(p.company_name).trim(),
          String(p.industry || '').trim(),
          String(p.address || '').trim(),
          String(p.description || '').trim(),
          String(p.website || '').trim(),
          u.id,
        ]
      );
    } else {
      const skillsText = Array.isArray(p.skills)
        ? p.skills.map((s) => String(s).trim()).filter(Boolean).join(', ')
        : String(p.skills || '').trim();
      await conn.execute(
        'UPDATE users SET full_name = ?, phone = ?, address = ?, education = ?, skills = ?, summary = ? WHERE id = ?',
        [
          String(p.full_name).trim(),
          String(p.phone || '').trim(),
          String(p.address || '').trim(),
          String(p.education || '').trim(),
          skillsText,
          String(p.summary || '').trim(),
          u.id,
        ]
      );
    }
  });
  res.json({ message: 'Profile updated' });
}));

module.exports = router;
