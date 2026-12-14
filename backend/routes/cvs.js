const fs = require('fs');
const path = require('path');
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { query, queryOne, execute } = require('../db');
const { asyncHandler, formatCv, getCompanyByUserId } = require('../utils/helpers');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { UPLOADS_DIR, uploadCv } = require('../middleware/upload');
const { createRateLimiter } = require('../middleware/rateLimit');
const { extractCvFromFile } = require('../ai/geminiService');

const router = express.Router();

const cvUploadLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  message: 'Terlalu banyak unggahan CV dalam waktu singkat. Coba lagi sebentar.',
});

router.get('/cvs', authMiddleware, requireRole('seeker'), asyncHandler(async (req, res) => {
  const rows = await query(
    'SELECT id, user_id, file_name, file_path, file_type, parsed_data, uploaded_at FROM cvs WHERE user_id = ? ORDER BY uploaded_at DESC',
    [req.user.id]
  );
  res.json(rows.map((r) => formatCv(r, false)));
}));

router.post('/cvs', authMiddleware, requireRole('seeker'), cvUploadLimiter, uploadCv.single('file'), asyncHandler(async (req, res) => {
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
        has_file: true,
        parsed_data: extraction.parsed_data,
        uploaded_at: uploadedAt.getTime(),
      },
    });
  } catch (err) {
    fs.unlink(file.path, () => {});
    res.status(500).json({ message: `Gagal memproses CV: ${err.message}` });
  }
}));

/**
 * Unduh file CV secara aman (terautentikasi & terotorisasi).
 * Hanya boleh diakses pemilik CV (seeker) atau HR perusahaan yang menerima lamaran dengan CV ini.
 */
router.get('/cvs/:id/download', authMiddleware, asyncHandler(async (req, res) => {
  const cv = await queryOne(
    'SELECT id, user_id, file_name, file_path, file_type FROM cvs WHERE id = ?',
    [req.params.id]
  );
  if (!cv) return res.status(404).json({ message: 'CV tidak ditemukan' });

  let authorized = false;
  if (req.user.role === 'seeker' && cv.user_id === req.user.id) {
    authorized = true;
  } else if (req.user.role === 'company') {
    const comp = await getCompanyByUserId(req.user.id);
    if (comp) {
      const appLink = await queryOne(
        `SELECT a.id FROM applications a
         INNER JOIN jobs j ON j.id = a.job_id
         WHERE a.cv_id = ? AND j.company_id = ?
         LIMIT 1`,
        [cv.id, comp.id]
      );
      authorized = Boolean(appLink);
    }
  }

  if (!authorized) {
    return res.status(403).json({ message: 'Anda tidak memiliki izin mengakses berkas CV ini' });
  }

  if (!cv.file_path) {
    return res.status(404).json({ message: 'Berkas fisik CV tidak tersedia (data demo)' });
  }

  const resolved = path.resolve(cv.file_path);
  if (!resolved.startsWith(UPLOADS_DIR) || !fs.existsSync(resolved)) {
    return res.status(404).json({ message: 'File CV tidak ditemukan di server' });
  }

  res.download(resolved, cv.file_name);
}));

router.delete('/cvs/:id', authMiddleware, requireRole('seeker'), asyncHandler(async (req, res) => {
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

module.exports = router;
