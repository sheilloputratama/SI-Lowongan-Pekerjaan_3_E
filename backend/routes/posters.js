const fs = require('fs');
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { query, queryOne, execute, withTransaction, toEpochMs } = require('../db');
const {
  asyncHandler,
  formatJob,
  getLatestCv,
  persistMatchResults,
} = require('../utils/helpers');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { uploadPoster } = require('../middleware/upload');
const { createRateLimiter } = require('../middleware/rateLimit');
const { scanPosterImage, matchBatch } = require('../ai/geminiService');

const router = express.Router();

const posterScanLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  message: 'Terlalu banyak pemindaian poster dalam waktu singkat. Coba lagi sebentar.',
});

router.post('/poster/scan', authMiddleware, requireRole('seeker'), posterScanLimiter, uploadPoster.single('file'), asyncHandler(async (req, res) => {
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

router.post('/poster/scans/:id/confirm', authMiddleware, requireRole('seeker'), asyncHandler(async (req, res) => {
  const scan = await queryOne('SELECT * FROM poster_scans WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id,
  ]);
  if (!scan) return res.status(404).json({ message: 'Scan tidak ditemukan' });

  const fields = req.body || {};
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

router.get('/poster/scans', authMiddleware, requireRole('seeker'), asyncHandler(async (req, res) => {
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

router.delete('/poster/scans/:id', authMiddleware, asyncHandler(async (req, res) => {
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

module.exports = router;
