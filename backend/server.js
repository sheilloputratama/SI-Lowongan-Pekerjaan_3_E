const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');

dotenv.config({ path: path.resolve(__dirname, '.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const {
  query,
  queryOne,
  execute,
  withTransaction,
  parseJson,
  toEpochMs,
  testConnection,
} = require('./db');
const { seedIfEmpty } = require('./db/seed');
const {
  MODEL_NAME,
  FALLBACK_MODEL,
  FAST_FLASH_MODEL,
  isAiEnabled,
  extractCvFromFile,
  scanPosterImage,
  matchBatch,
  matchSingle,
} = require('./ai/geminiService');

const app = express();
const PORT = process.env.PORT || 8000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret';

app.use(cors());
app.use(express.json());
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---- Formatters & DB Helpers ----
function formatJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    company_id: row.company_id ?? null,
    company_name: row.company_name,
    source: row.source,
    title: row.title,
    description: row.description || '',
    requirements: row.requirements || '',
    location: row.location || '',
    job_type: row.job_type || '',
    category: row.category || '',
    contact_info: row.contact_info || '',
    external_url: row.external_url ?? null,
    status: row.status,
    created_at: toEpochMs(row.created_at),
  };
}

function formatCv(row, includeText = false) {
  if (!row) return null;
  const base = {
    id: row.id,
    user_id: row.user_id,
    file_name: row.file_name,
    file_type: row.file_type,
    parsed_data: parseJson(row.parsed_data),
    uploaded_at: toEpochMs(row.uploaded_at),
  };
  if (includeText) {
    base.extracted_text = row.extracted_text || '';
  }
  return base;
}

async function getCompanyByUserId(userId) {
  return queryOne(
    'SELECT id, user_id, name, industry, address, description, website FROM companies WHERE user_id = ?',
    [userId]
  );
}

async function getLatestCv(userId) {
  const row = await queryOne(
    'SELECT id, user_id, file_name, file_type, extracted_text, parsed_data, uploaded_at FROM cvs WHERE user_id = ? ORDER BY uploaded_at DESC LIMIT 1',
    [userId]
  );
  return formatCv(row, true);
}

/**
 * Menyimpan hasil perhitungan match ke tabel match_results (upsert per cv_id + job_id).
 */
async function persistMatchResults(matches) {
  const valid = matches.filter((m) => m && m.cv_id && m.job_id);
  if (!valid.length) return;
  for (const m of valid) {
    await execute(
      `INSERT INTO match_results (id, cv_id, job_id, score, matched_skills, missing_skills, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         score = VALUES(score),
         matched_skills = VALUES(matched_skills),
         missing_skills = VALUES(missing_skills),
         reason = VALUES(reason),
         created_at = CURRENT_TIMESTAMP`,
      [
        uuidv4(),
        m.cv_id,
        m.job_id,
        Number(m.score ?? 0),
        JSON.stringify(m.matched_skills || []),
        JSON.stringify(m.missing_skills || []),
        m.summary || null,
      ]
    );
  }
}

async function optionalUserFromHeader(req) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    return await queryOne('SELECT id, role, email, full_name, phone FROM users WHERE id = ?', [payload.id]);
  } catch {
    return null;
  }
}

const authMiddleware = asyncHandler(async (req, res, next) => {
  const auth = req.headers.authorization?.split(' ')[1];
  if (!auth) return res.status(401).json({ message: 'Token diperlukan' });
  try {
    const payload = jwt.verify(auth, JWT_SECRET);
    const user = await queryOne('SELECT id, role, email, full_name, phone FROM users WHERE id = ?', [payload.id]);
    if (!user) return res.status(401).json({ message: 'User tidak ditemukan' });
    req.user = user;
    next();
  } catch (e) {
    return res.status(401).json({ message: e.message });
  }
});

// ---- Multer config for uploads ----
const upload = multer({
  dest: path.join(__dirname, 'uploads'),
  limits: { fileSize: 2 * 1024 * 1024 },
});

// ---- Health check ----
app.get('/api/health', asyncHandler(async (req, res) => {
  const dbConnected = await testConnection();
  res.json({
    status: dbConnected ? 'ok' : 'degraded',
    db_connected: dbConnected,
    ai_enabled: isAiEnabled(),
    model: MODEL_NAME,
    fallback_models: [FALLBACK_MODEL, FAST_FLASH_MODEL],
  });
}));

// ---- Auth routes ----
app.post('/api/auth/register', asyncHandler(async (req, res) => {
  const { role, email, password, full_name, phone, company_name, industry, address } = req.body;
  if (!email || !password || !full_name || !['seeker', 'company'].includes(role)) {
    return res.status(400).json({ message: 'Data registrasi tidak lengkap atau role tidak valid' });
  }
  if (role === 'company' && !company_name) {
    return res.status(400).json({ message: 'Nama perusahaan wajib diisi' });
  }

  const normEmail = email.trim().toLowerCase();
  const exists = await queryOne('SELECT id FROM users WHERE email = ?', [normEmail]);
  if (exists) return res.status(400).json({ message: 'Email sudah terdaftar' });

  const user = {
    id: uuidv4(),
    role,
    email: normEmail,
    password_hash: bcrypt.hashSync(password, 10),
    full_name: full_name.trim(),
    phone: phone || '',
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
        name: company_name.trim(),
        industry: industry || '',
        address: address || '',
        description: '',
        website: '',
      };
      await conn.execute(
        'INSERT INTO companies (id, user_id, name, industry, address, description, website) VALUES (?, ?, ?, ?, ?, ?, ?)',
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

app.post('/api/auth/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ message: 'Email dan password wajib diisi' });
  }
  const normEmail = email.trim().toLowerCase();
  const u = await queryOne(
    'SELECT id, role, email, password_hash, full_name, phone FROM users WHERE email = ?',
    [normEmail]
  );
  if (!u || !bcrypt.compareSync(password, u.password_hash)) {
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

app.get('/api/auth/me', authMiddleware, asyncHandler(async (req, res) => {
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

// ---- Profile ----
app.get('/api/profile', authMiddleware, asyncHandler(async (req, res) => {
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
    });
  }
  res.json({ full_name: u.full_name, phone: u.phone, email: u.email });
}));

app.put('/api/profile', authMiddleware, asyncHandler(async (req, res) => {
  const u = req.user;
  const p = req.body;
  await withTransaction(async (conn) => {
    await conn.execute('UPDATE users SET full_name = ?, phone = ? WHERE id = ?', [
      p.full_name,
      p.phone || '',
      u.id,
    ]);
    if (u.role === 'company') {
      await conn.execute(
        'UPDATE companies SET name = ?, industry = ?, address = ?, description = ? WHERE user_id = ?',
        [p.company_name, p.industry || '', p.address || '', p.description || '', u.id]
      );
    }
  });
  res.json({ message: 'Profile updated' });
}));

// ---- CV (Ekstraksi PDF/DOCX + Gemini CVData) ----
app.get('/api/cvs', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const rows = await query(
    'SELECT id, user_id, file_name, file_type, parsed_data, uploaded_at FROM cvs WHERE user_id = ? ORDER BY uploaded_at DESC',
    [req.user.id]
  );
  res.json(rows.map((r) => formatCv(r, false)));
}));

app.post('/api/cvs', authMiddleware, upload.single('file'), asyncHandler(async (req, res) => {
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const file = req.file;
  if (!file) return res.status(400).json({ message: 'Berkas CV wajib diunggah' });

  const fileType = path.extname(file.originalname).toLowerCase().replace('.', '');
  try {
    const extraction = await extractCvFromFile(file.path, fileType);
    const id = uuidv4();
    const uploadedAt = new Date();
    await execute(
      `INSERT INTO cvs (id, user_id, file_name, file_path, file_type, extracted_text, parsed_data, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        req.user.id,
        file.originalname,
        file.path,
        fileType,
        extraction.extracted_text,
        extraction.parsed_data ? JSON.stringify(extraction.parsed_data) : null,
        uploadedAt,
      ]
    );
    res.json({
      message: extraction.used_ai ? 'CV diunggah dan berhasil diekstrak oleh AI' : 'CV uploaded',
      cv: {
        id,
        file_name: file.originalname,
        file_type: fileType,
        parsed_data: extraction.parsed_data,
        uploaded_at: uploadedAt.getTime(),
      },
    });
  } catch (err) {
    fs.unlink(file.path, () => {});
    res.status(500).json({ message: `Gagal memproses CV: ${err.message}` });
  }
}));

app.delete('/api/cvs/:id', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const { id } = req.params;
  const used = await queryOne('SELECT id FROM applications WHERE cv_id = ? LIMIT 1', [id]);
  if (used) {
    return res.status(400).json({ message: 'CV ini dipakai pada lamaran dan tidak bisa dihapus' });
  }
  const existing = await queryOne('SELECT id, file_path FROM cvs WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!existing) return res.status(404).json({ message: 'CV tidak ditemukan' });

  await execute('DELETE FROM cvs WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (existing.file_path) fs.unlink(existing.file_path, () => {});
  res.json({ message: 'CV dihapus' });
}));

// ---- Jobs (search + AI batch recommendation) ----
app.get('/api/jobs', asyncHandler(async (req, res) => {
  const u = await optionalUserFromHeader(req);
  const cv = u && u.role === 'seeker' ? await getLatestCv(u.id) : null;
  const { q = '', location = '', job_type = '', category = '', sort_by = 'terbaru' } = req.query;

  const conditions = ["status = 'aktif'", "source != 'poster'"];
  const params = [];

  if (q.trim()) {
    const like = `%${q.trim()}%`;
    conditions.push('(title LIKE ? OR company_name LIKE ? OR requirements LIKE ?)');
    params.push(like, like, like);
  }
  if (location.trim()) {
    conditions.push('location LIKE ?');
    params.push(`%${location.trim()}%`);
  }
  if (job_type) {
    conditions.push('job_type = ?');
    params.push(job_type);
  }
  if (category) {
    conditions.push('category = ?');
    params.push(category);
  }

  const rawRows = await query(
    `SELECT * FROM jobs WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC`,
    params
  );
  const filtered = rawRows.map(formatJob);

  let matchMap = new Map();
  if (cv && filtered.length) {
    matchMap = await matchBatch([cv], filtered, 'jobs');
    await persistMatchResults([...matchMap.values()]);
  }

  const rows = filtered.map((j, idx) => ({
    ...j,
    match_score: cv ? (matchMap.get(idx)?.score ?? null) : null,
  }));

  const sorted =
    sort_by === 'skor' && cv
      ? rows.sort((a, b) => (b.match_score ?? -1) - (a.match_score ?? -1))
      : rows;

  res.json(sorted);
}));

app.get('/api/jobs/:id', asyncHandler(async (req, res) => {
  const row = await queryOne('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });
  const job = formatJob(row);

  const u = await optionalUserFromHeader(req);
  const seeker = u && u.role === 'seeker' ? u : null;
  let match = null;
  if (seeker) {
    const cv = await getLatestCv(seeker.id);
    if (cv) {
      match = await matchSingle(cv, job);
      if (match) await persistMatchResults([match]);
    }
  }

  const existingApp = seeker
    ? await queryOne('SELECT id FROM applications WHERE job_id = ? AND user_id = ? LIMIT 1', [job.id, seeker.id])
    : null;
  res.json({ ...job, match, applied: Boolean(existingApp) });
}));

// ---- Company CRUD ----
app.get('/api/company/jobs', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = await getCompanyByUserId(req.user.id);
  if (!comp) return res.status(404).json({ message: 'Profil perusahaan tidak ditemukan' });

  const rows = await query(
    `SELECT j.*, COUNT(a.id) AS applicant_count
     FROM jobs j
     LEFT JOIN applications a ON a.job_id = j.id
     WHERE j.company_id = ?
     GROUP BY j.id
     ORDER BY j.created_at DESC`,
    [comp.id]
  );
  res.json(rows.map((r) => ({ ...formatJob(r), applicant_count: Number(r.applicant_count || 0) })));
}));

app.get('/api/company/jobs/:id', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = await getCompanyByUserId(req.user.id);
  const row = comp
    ? await queryOne('SELECT * FROM jobs WHERE id = ? AND company_id = ?', [req.params.id, comp.id])
    : null;
  if (!row) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });
  res.json(formatJob(row));
}));

app.post('/api/company/jobs', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = await getCompanyByUserId(req.user.id);
  if (!comp) return res.status(404).json({ message: 'Profil perusahaan tidak ditemukan' });

  const p = req.body;
  const id = uuidv4();
  const createdAt = new Date();
  const status = p.status === 'ditutup' ? 'ditutup' : 'aktif';

  await execute(
    `INSERT INTO jobs
      (id, company_id, company_name, source, title, description, requirements, location, job_type, category, contact_info, external_url, status, created_at)
     VALUES (?, ?, ?, 'internal', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    [
      id,
      comp.id,
      comp.name,
      p.title,
      p.description || '',
      p.requirements || '',
      p.location || '',
      p.job_type || 'Penuh waktu',
      p.category || 'Lainnya',
      p.contact_info || '',
      status,
      createdAt,
    ]
  );

  const created = await queryOne('SELECT * FROM jobs WHERE id = ?', [id]);
  res.json(formatJob(created));
}));

app.put('/api/company/jobs/:id', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = await getCompanyByUserId(req.user.id);
  const existing = comp
    ? await queryOne('SELECT * FROM jobs WHERE id = ? AND company_id = ?', [req.params.id, comp.id])
    : null;
  if (!existing) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });

  const p = req.body;
  const nextStatus = p.status !== undefined ? (p.status === 'ditutup' ? 'ditutup' : 'aktif') : existing.status;
  await execute(
    `UPDATE jobs
     SET title = ?, description = ?, requirements = ?, location = ?, job_type = ?, category = ?, contact_info = ?, status = ?
     WHERE id = ? AND company_id = ?`,
    [
      p.title ?? existing.title,
      p.description ?? existing.description,
      p.requirements ?? existing.requirements,
      p.location ?? existing.location,
      p.job_type ?? existing.job_type,
      p.category ?? existing.category,
      p.contact_info ?? existing.contact_info,
      nextStatus,
      req.params.id,
      comp.id,
    ]
  );

  const updated = await queryOne('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
  res.json(formatJob(updated));
}));

app.delete('/api/company/jobs/:id', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = await getCompanyByUserId(req.user.id);
  if (!comp) return res.status(404).json({ message: 'Profil perusahaan tidak ditemukan' });
  await execute('DELETE FROM jobs WHERE id = ? AND company_id = ?', [req.params.id, comp.id]);
  res.json({ message: 'Job dihapus' });
}));

// ---- Applications & AI Candidate Ranking ----
app.post('/api/jobs/:id/apply', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const jobRow = await queryOne('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
  if (!jobRow) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });
  if (jobRow.source !== 'internal' || jobRow.status !== 'aktif') {
    return res.status(400).json({ message: 'Lowongan ini tidak menerima lamaran' });
  }

  const already = await queryOne(
    'SELECT id FROM applications WHERE job_id = ? AND user_id = ? LIMIT 1',
    [jobRow.id, req.user.id]
  );
  if (already) return res.status(400).json({ message: 'Kamu sudah melamar lowongan ini' });

  const { cv_id } = req.body;
  const cvRow = await queryOne('SELECT * FROM cvs WHERE id = ? AND user_id = ?', [cv_id, req.user.id]);
  if (!cvRow) return res.status(400).json({ message: 'Pilih CV terlebih dahulu' });

  const job = formatJob(jobRow);
  const cv = formatCv(cvRow, true);
  const match = await matchSingle(cv, job);
  if (match) await persistMatchResults([match]);

  await execute(
    `INSERT INTO applications (id, job_id, user_id, cv_id, status, match_score)
     VALUES (?, ?, ?, ?, 'Dikirim', ?)`,
    [uuidv4(), job.id, req.user.id, cv_id, match?.score ?? 0]
  );
  res.json({ message: 'Lamaran berhasil' });
}));

app.get('/api/applications/me', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const rows = await query(
    `SELECT a.*, COALESCE(j.title, '(DIHAPUS)') AS job_title, COALESCE(j.company_name, '-') AS company_name, COALESCE(c.file_name, '-') AS cv_file_name
     FROM applications a
     LEFT JOIN jobs j ON j.id = a.job_id
     LEFT JOIN cvs c ON c.id = a.cv_id
     WHERE a.user_id = ?
     ORDER BY a.applied_at DESC`,
    [req.user.id]
  );
  res.json(rows.map((r) => ({ ...r, applied_at: toEpochMs(r.applied_at) })));
}));

app.get('/api/company/jobs/:id/applicants', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = await getCompanyByUserId(req.user.id);
  const jobRow = comp
    ? await queryOne('SELECT * FROM jobs WHERE id = ? AND company_id = ?', [req.params.id, comp.id])
    : null;
  if (!jobRow) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });
  const job = formatJob(jobRow);

  const rows = await query(
    `SELECT a.*, u.full_name AS seeker_full_name, u.email AS seeker_email, u.phone AS seeker_phone,
            c.id AS cv_row_id, c.user_id AS cv_user_id, c.file_name AS cv_file_name, c.file_type AS cv_file_type,
            c.extracted_text AS cv_extracted_text, c.parsed_data AS cv_parsed_data, c.uploaded_at AS cv_uploaded_at
     FROM applications a
     LEFT JOIN users u ON u.id = a.user_id
     LEFT JOIN cvs c ON c.id = a.cv_id
     WHERE a.job_id = ?`,
    [job.id]
  );

  const validCvIndices = [];
  const validCvs = [];
  rows.forEach((r, idx) => {
    if (r.cv_row_id) {
      validCvIndices.push(idx);
      validCvs.push(
        formatCv(
          {
            id: r.cv_row_id,
            user_id: r.cv_user_id,
            file_name: r.cv_file_name,
            file_type: r.cv_file_type,
            extracted_text: r.cv_extracted_text,
            parsed_data: r.cv_parsed_data,
            uploaded_at: r.cv_uploaded_at,
          },
          true
        )
      );
    }
  });

  const batchResults = validCvs.length ? await matchBatch(validCvs, [job], 'candidates') : new Map();
  const matchByAppIdx = new Map();
  validCvIndices.forEach((appIdx, cvIdx) => {
    matchByAppIdx.set(appIdx, batchResults.get(cvIdx) || null);
  });

  await persistMatchResults([...matchByAppIdx.values()]);

  const applicants = await Promise.all(
    rows.map(async (r, idx) => {
      const match = matchByAppIdx.get(idx) || null;
      let score = r.match_score;
      if (match && match.score !== score) {
        score = match.score;
        await execute('UPDATE applications SET match_score = ? WHERE id = ?', [score, r.id]);
      }
      return {
        id: r.id,
        job_id: r.job_id,
        user_id: r.user_id,
        cv_id: r.cv_id,
        status: r.status,
        match_score: score,
        applied_at: toEpochMs(r.applied_at),
        cv_file_name: r.cv_file_name || '-',
        applicant: {
          full_name: r.seeker_full_name || 'Kandidat',
          email: r.seeker_email || '-',
          phone: r.seeker_phone || '',
        },
        match,
      };
    })
  );

  applicants.sort((a, b) => (b.match_score ?? 0) - (a.match_score ?? 0) || a.applied_at - b.applied_at);
  res.json({ job, applicants });
}));

app.patch('/api/applications/:id/status', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const { status } = req.body;
  const allowed = ['Dikirim', 'Ditinjau', 'Diterima', 'Ditolak'];
  if (!allowed.includes(status)) return res.status(400).json({ message: 'Status tidak valid' });

  const comp = await getCompanyByUserId(req.user.id);
  const owned = comp
    ? await queryOne(
        'SELECT a.id FROM applications a INNER JOIN jobs j ON j.id = a.job_id WHERE a.id = ? AND j.company_id = ?',
        [req.params.id, comp.id]
      )
    : null;
  if (!owned) return res.status(404).json({ message: 'Lamaran tidak ditemukan' });

  await execute('UPDATE applications SET status = ? WHERE id = ?', [status, req.params.id]);
  res.json({ message: 'Status diupdate' });
}));

// ---- Poster Scan (Gemini Vision AI) ----
app.post('/api/poster/scan', authMiddleware, upload.single('file'), asyncHandler(async (req, res) => {
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  if (!req.file) return res.status(400).json({ message: 'Gambar poster wajib diunggah' });

  try {
    const { fields, confidence } = await scanPosterImage(req.file.path, req.file.mimetype);
    const scanId = uuidv4();
    await execute(
      `INSERT INTO poster_scans (id, user_id, file_path, extracted_data, status)
       VALUES (?, ?, ?, ?, 'pending')`,
      [scanId, req.user.id, req.file.path, JSON.stringify({ fields, confidence })]
    );
    res.json({ scan_id: scanId, fields, confidence });
  } catch (err) {
    fs.unlink(req.file.path, () => {});
    res.status(500).json({ message: `Gagal memindai poster dengan AI: ${err.message}` });
  }
}));

app.post('/api/poster/scans/:id/confirm', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const scan = await queryOne('SELECT * FROM poster_scans WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id,
  ]);
  if (!scan) return res.status(404).json({ message: 'Scan tidak ditemukan' });

  const fields = req.body;
  const jobId = uuidv4();
  await withTransaction(async (conn) => {
    await conn.execute(
      `INSERT INTO jobs
        (id, company_id, company_name, source, title, description, requirements, location, job_type, category, contact_info, external_url, status)
       VALUES (?, NULL, ?, 'poster', ?, ?, ?, ?, ?, ?, ?, NULL, 'aktif')`,
      [
        jobId,
        fields.company_name || 'External',
        fields.title || 'Lowongan Poster',
        fields.description || '',
        fields.requirements || '',
        fields.location || '',
        fields.job_type || 'Penuh waktu',
        fields.category || 'Lainnya',
        fields.contact_info || '',
      ]
    );
    await conn.execute(
      "UPDATE poster_scans SET status = 'confirmed', job_id = ? WHERE id = ? AND user_id = ?",
      [jobId, scan.id, req.user.id]
    );
  });

  res.json({ message: 'Poster confirmed', job_id: jobId });
}));

app.get('/api/poster/scans', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const cv = await getLatestCv(req.user.id);
  const confirmedScans = await query(
    "SELECT id, status, job_id, scanned_at FROM poster_scans WHERE user_id = ? AND status = 'confirmed' ORDER BY scanned_at DESC",
    [req.user.id]
  );

  const jobIds = confirmedScans.map((s) => s.job_id).filter(Boolean);
  const jobMap = new Map();
  if (jobIds.length) {
    const placeholders = jobIds.map(() => '?').join(',');
    const jobRows = await query(`SELECT * FROM jobs WHERE id IN (${placeholders})`, jobIds);
    jobRows.forEach((r) => jobMap.set(r.id, formatJob(r)));
  }

  const scanJobs = confirmedScans.map((s) => jobMap.get(s.job_id)).filter(Boolean);
  const matchMap = cv && scanJobs.length ? await matchBatch([cv], scanJobs, 'jobs') : new Map();
  if (matchMap.size) await persistMatchResults([...matchMap.values()]);

  let jobIdx = 0;
  const list = confirmedScans.map((s) => {
    const job = jobMap.get(s.job_id) || null;
    let match = null;
    if (job) {
      match = cv ? matchMap.get(jobIdx) || null : null;
      jobIdx++;
    }
    return {
      id: s.id,
      status: s.status,
      scanned_at: toEpochMs(s.scanned_at),
      job,
      match,
      match_score: match ? match.score : null,
    };
  });

  res.json(list);
}));

app.delete('/api/poster/scans/:id', authMiddleware, asyncHandler(async (req, res) => {
  const scan = await queryOne('SELECT * FROM poster_scans WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id,
  ]);
  if (!scan) return res.status(404).json({ message: 'Scan tidak ditemukan' });

  await withTransaction(async (conn) => {
    await conn.execute('DELETE FROM poster_scans WHERE id = ? AND user_id = ?', [scan.id, req.user.id]);
    if (scan.job_id) {
      await conn.execute("DELETE FROM jobs WHERE id = ? AND source = 'poster'", [scan.job_id]);
    }
  });
  if (scan.file_path) fs.unlink(scan.file_path, () => {});
  res.json({ message: 'Scan dihapus' });
}));

// ---- Global Error Handler ----
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(err.status || 500).json({ message: err.message || 'Terjadi kesalahan pada server' });
});

async function startServer() {
  try {
    await seedIfEmpty();
  } catch (err) {
    console.error('Peringatan inisialisasi MySQL:', err.message);
  }
  app.listen(PORT, () => {
    console.log(`Backend running on http://localhost:${PORT}`);
    console.log(
      `Gemini AI: ${isAiEnabled() ? 'AKTIF' : 'NONAKTIF (fallback)'} | model=${MODEL_NAME} | fallback=${FALLBACK_MODEL}, ${FAST_FLASH_MODEL}`
    );
  });
}

startServer();
