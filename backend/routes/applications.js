const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { query, queryOne, execute, toEpochMs } = require('../db');
const {
  asyncHandler,
  formatJob,
  formatCv,
  getCompanyByUserId,
  persistMatchResults,
  createNotification,
} = require('../utils/helpers');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { matchBatch, matchSingle } = require('../ai/geminiService');

const router = express.Router();

router.post('/jobs/:id/apply', authMiddleware, requireRole('seeker'), asyncHandler(async (req, res) => {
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

  const { cv_id } = req.body || {};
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

  // Kirim notifikasi ke HR pemilik perusahaan
  if (jobRow.company_id) {
    const compOwner = await queryOne('SELECT user_id FROM companies WHERE id = ?', [jobRow.company_id]);
    if (compOwner) {
      await createNotification({
        userId: compOwner.user_id,
        title: 'Pelamar Baru Masuk',
        message: `${req.user.full_name} melamar untuk posisi ${job.title} (skor kecocokan ${match?.score ?? 0}%).`,
        link: `/company/jobs/${job.id}/applicants`,
      });
    }
  }

  res.json({ message: 'Lamaran berhasil' });
}));

router.get('/applications/me', authMiddleware, requireRole('seeker'), asyncHandler(async (req, res) => {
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

router.get('/company/jobs/:id/applicants', authMiddleware, requireRole('company'), asyncHandler(async (req, res) => {
  const comp = await getCompanyByUserId(req.user.id);
  const jobRow = comp
    ? await queryOne('SELECT * FROM jobs WHERE id = ? AND company_id = ?', [req.params.id, comp.id])
    : null;
  if (!jobRow) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });
  const job = formatJob(jobRow);

  const rows = await query(
    `SELECT a.*, u.full_name AS seeker_full_name, u.email AS seeker_email, u.phone AS seeker_phone,
            c.id AS cv_row_id, c.user_id AS cv_user_id, c.file_name AS cv_file_name, c.file_path AS cv_file_path,
            c.file_type AS cv_file_type, c.extracted_text AS cv_extracted_text, c.parsed_data AS cv_parsed_data, c.uploaded_at AS cv_uploaded_at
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
            file_path: r.cv_file_path,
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
        cv_downloadable: Boolean(r.cv_file_path),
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

router.patch('/applications/:id/status', authMiddleware, requireRole('company'), asyncHandler(async (req, res) => {
  const { status } = req.body || {};
  const allowed = ['Dikirim', 'Ditinjau', 'Diterima', 'Ditolak'];
  if (!allowed.includes(status)) return res.status(400).json({ message: 'Status tidak valid' });

  const comp = await getCompanyByUserId(req.user.id);
  const owned = comp
    ? await queryOne(
        `SELECT a.id, a.user_id, j.title AS job_title, j.company_name
         FROM applications a
         INNER JOIN jobs j ON j.id = a.job_id
         WHERE a.id = ? AND j.company_id = ?`,
        [req.params.id, comp.id]
      )
    : null;
  if (!owned) return res.status(404).json({ message: 'Lamaran tidak ditemukan' });

  await execute('UPDATE applications SET status = ? WHERE id = ?', [status, req.params.id]);

  // Kirim notifikasi ke pelamar tentang perubahan status
  await createNotification({
    userId: owned.user_id,
    title: `Status Lamaran: ${status}`,
    message: `Lamaran Anda untuk posisi ${owned.job_title} di ${owned.company_name} kini berstatus "${status}".`,
    link: '/applications',
  });

  res.json({ message: 'Status diupdate' });
}));

// ---- Notifications ----
router.get('/notifications', authMiddleware, asyncHandler(async (req, res) => {
  const rows = await query(
    `SELECT id, title, message, link, is_read, created_at
     FROM notifications
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT 20`,
    [req.user.id]
  );
  const items = rows.map((r) => ({
    id: r.id,
    title: r.title,
    message: r.message,
    link: r.link || null,
    is_read: Boolean(r.is_read),
    created_at: toEpochMs(r.created_at),
  }));
  const unread_count = items.filter((n) => !n.is_read).length;
  res.json({ items, unread_count });
}));

router.patch('/notifications/read', authMiddleware, asyncHandler(async (req, res) => {
  const { id } = req.body || {};
  if (id) {
    await execute('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [id, req.user.id]);
  } else {
    await execute('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0', [req.user.id]);
  }
  res.json({ message: 'Notifikasi ditandai sudah dibaca' });
}));

module.exports = router;
