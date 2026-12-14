const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { query, queryOne, execute } = require('../db');
const {
  asyncHandler,
  formatJob,
  getCompanyByUserId,
  getLatestCv,
  persistMatchResults,
} = require('../utils/helpers');
const { optionalUserFromHeader, authMiddleware, requireRole } = require('../middleware/auth');
const { matchBatch, matchSingle } = require('../ai/geminiService');

const router = express.Router();

// ---- Public / Seeker Jobs (search, pagination, bookmark flag, AI batch matching) ----
router.get('/jobs', asyncHandler(async (req, res) => {
  const u = await optionalUserFromHeader(req);
  const seeker = u && u.role === 'seeker' ? u : null;
  const cv = seeker ? await getLatestCv(seeker.id) : null;
  const {
    q = '',
    location = '',
    job_type = '',
    category = '',
    sort_by = 'terbaru',
    page,
    limit,
  } = req.query;

  const conditions = ["status = 'aktif'", "source != 'poster'"];
  const params = [];

  if (String(q).trim()) {
    const like = `%${String(q).trim()}%`;
    conditions.push('(title LIKE ? OR company_name LIKE ? OR requirements LIKE ?)');
    params.push(like, like, like);
  }
  if (String(location).trim()) {
    conditions.push('location LIKE ?');
    params.push(`%${String(location).trim()}%`);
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

  const bookmarkedIds = new Set();
  if (seeker && filtered.length) {
    const savedRows = await query('SELECT job_id FROM saved_jobs WHERE user_id = ?', [seeker.id]);
    savedRows.forEach((r) => bookmarkedIds.add(r.job_id));
  }

  let matchMap = new Map();
  if (cv && filtered.length) {
    matchMap = await matchBatch([cv], filtered, 'jobs');
    await persistMatchResults([...matchMap.values()]);
  }

  const rows = filtered.map((j, idx) => ({
    ...j,
    match_score: cv ? (matchMap.get(idx)?.score ?? null) : null,
    bookmarked: seeker ? bookmarkedIds.has(j.id) : false,
  }));

  const sorted =
    sort_by === 'skor' && cv
      ? rows.sort((a, b) => (b.match_score ?? -1) - (a.match_score ?? -1))
      : rows;

  if (page !== undefined) {
    const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 6));
    const total = sorted.length;
    const totalPages = Math.max(1, Math.ceil(total / limitNum));
    const start = (pageNum - 1) * limitNum;
    return res.json({
      items: sorted.slice(start, start + limitNum),
      total,
      page: Math.min(pageNum, totalPages),
      limit: limitNum,
      total_pages: totalPages,
    });
  }

  res.json(sorted);
}));

router.get('/jobs/:id', asyncHandler(async (req, res) => {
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

  const [existingApp, savedRow] = seeker
    ? await Promise.all([
        queryOne('SELECT id FROM applications WHERE job_id = ? AND user_id = ? LIMIT 1', [job.id, seeker.id]),
        queryOne('SELECT id FROM saved_jobs WHERE job_id = ? AND user_id = ? LIMIT 1', [job.id, seeker.id]),
      ])
    : [null, null];

  res.json({ ...job, match, applied: Boolean(existingApp), bookmarked: Boolean(savedRow) });
}));

// ---- Bookmarks / Simpan Lowongan ----
router.get('/bookmarks', authMiddleware, requireRole('seeker'), asyncHandler(async (req, res) => {
  const rows = await query(
    `SELECT j.*, s.saved_at
     FROM saved_jobs s
     INNER JOIN jobs j ON j.id = s.job_id
     WHERE s.user_id = ?
     ORDER BY s.saved_at DESC`,
    [req.user.id]
  );
  const jobs = rows.map(formatJob);
  const cv = await getLatestCv(req.user.id);
  const matchMap = cv && jobs.length ? await matchBatch([cv], jobs, 'jobs') : new Map();
  if (matchMap.size) await persistMatchResults([...matchMap.values()]);

  res.json(
    jobs.map((j, idx) => ({
      ...j,
      bookmarked: true,
      match_score: cv ? (matchMap.get(idx)?.score ?? null) : null,
    }))
  );
}));

router.post('/bookmarks/:jobId', authMiddleware, requireRole('seeker'), asyncHandler(async (req, res) => {
  const job = await queryOne('SELECT id FROM jobs WHERE id = ?', [req.params.jobId]);
  if (!job) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });

  await execute(
    'INSERT IGNORE INTO saved_jobs (id, user_id, job_id) VALUES (?, ?, ?)',
    [uuidv4(), req.user.id, job.id]
  );
  res.json({ message: 'Lowongan disimpan', bookmarked: true });
}));

router.delete('/bookmarks/:jobId', authMiddleware, requireRole('seeker'), asyncHandler(async (req, res) => {
  await execute('DELETE FROM saved_jobs WHERE user_id = ? AND job_id = ?', [req.user.id, req.params.jobId]);
  res.json({ message: 'Lowongan dihapus dari simpanan', bookmarked: false });
}));

// ---- Company Job CRUD ----
router.get('/company/jobs', authMiddleware, requireRole('company'), asyncHandler(async (req, res) => {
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

router.get('/company/jobs/:id', authMiddleware, requireRole('company'), asyncHandler(async (req, res) => {
  const comp = await getCompanyByUserId(req.user.id);
  const row = comp
    ? await queryOne('SELECT * FROM jobs WHERE id = ? AND company_id = ?', [req.params.id, comp.id])
    : null;
  if (!row) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });
  res.json(formatJob(row));
}));

router.post('/company/jobs', authMiddleware, requireRole('company'), asyncHandler(async (req, res) => {
  const comp = await getCompanyByUserId(req.user.id);
  if (!comp) return res.status(404).json({ message: 'Profil perusahaan tidak ditemukan' });

  const p = req.body || {};
  if (!p.title || !String(p.title).trim()) {
    return res.status(400).json({ message: 'Judul lowongan wajib diisi' });
  }
  if (!p.location || !String(p.location).trim()) {
    return res.status(400).json({ message: 'Lokasi pekerjaan wajib diisi' });
  }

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
      String(p.title).trim(),
      String(p.description || '').trim(),
      String(p.requirements || '').trim(),
      String(p.location).trim(),
      p.job_type || 'Penuh waktu',
      p.category || 'Lainnya',
      String(p.contact_info || '').trim(),
      status,
      createdAt,
    ]
  );

  const created = await queryOne('SELECT * FROM jobs WHERE id = ?', [id]);
  res.json(formatJob(created));
}));

router.put('/company/jobs/:id', authMiddleware, requireRole('company'), asyncHandler(async (req, res) => {
  const comp = await getCompanyByUserId(req.user.id);
  const existing = comp
    ? await queryOne('SELECT * FROM jobs WHERE id = ? AND company_id = ?', [req.params.id, comp.id])
    : null;
  if (!existing) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });

  const p = req.body || {};
  const nextStatus = p.status !== undefined ? (p.status === 'ditutup' ? 'ditutup' : 'aktif') : existing.status;
  await execute(
    `UPDATE jobs
     SET title = ?, description = ?, requirements = ?, location = ?, job_type = ?, category = ?, contact_info = ?, status = ?
     WHERE id = ? AND company_id = ?`,
    [
      p.title !== undefined ? String(p.title).trim() : existing.title,
      p.description !== undefined ? String(p.description).trim() : existing.description,
      p.requirements !== undefined ? String(p.requirements).trim() : existing.requirements,
      p.location !== undefined ? String(p.location).trim() : existing.location,
      p.job_type ?? existing.job_type,
      p.category ?? existing.category,
      p.contact_info !== undefined ? String(p.contact_info).trim() : existing.contact_info,
      nextStatus,
      req.params.id,
      comp.id,
    ]
  );

  const updated = await queryOne('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
  res.json(formatJob(updated));
}));

router.delete('/company/jobs/:id', authMiddleware, requireRole('company'), asyncHandler(async (req, res) => {
  const comp = await getCompanyByUserId(req.user.id);
  if (!comp) return res.status(404).json({ message: 'Profil perusahaan tidak ditemukan' });
  await execute('DELETE FROM jobs WHERE id = ? AND company_id = ?', [req.params.id, comp.id]);
  res.json({ message: 'Job dihapus' });
}));

module.exports = router;
