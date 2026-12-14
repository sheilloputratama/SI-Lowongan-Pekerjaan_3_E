const { v4: uuidv4 } = require('uuid');
const { queryOne, execute, parseJson, toEpochMs } = require('../db');

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isValidEmail = (s) => EMAIL_RE.test(String(s || '').trim());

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
    has_file: Boolean(row.file_path),
    parsed_data: parseJson(row.parsed_data),
    uploaded_at: toEpochMs(row.uploaded_at),
  };
  if (includeText) {
    base.extracted_text = row.extracted_text || '';
  }
  return base;
}

async function getCompanyByUserId(userId) {
  const row = await queryOne(
    'SELECT id, user_id, name, industry, address, description, website, is_verified FROM companies WHERE user_id = ?',
    [userId]
  );
  if (!row) return null;
  return { ...row, is_verified: Boolean(row.is_verified) };
}

async function getLatestCv(userId) {
  const row = await queryOne(
    'SELECT id, user_id, file_name, file_path, file_type, extracted_text, parsed_data, uploaded_at FROM cvs WHERE user_id = ? ORDER BY uploaded_at DESC LIMIT 1',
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

async function createNotification({ userId, title, message, link = null }) {
  if (!userId || !title || !message) return;
  try {
    await execute(
      'INSERT INTO notifications (id, user_id, title, message, link) VALUES (?, ?, ?, ?, ?)',
      [uuidv4(), userId, title, message, link]
    );
  } catch (err) {
    console.warn('Gagal menyimpan notifikasi:', err.message);
  }
}

module.exports = {
  asyncHandler,
  isValidEmail,
  formatJob,
  formatCv,
  getCompanyByUserId,
  getLatestCv,
  persistMatchResults,
  createNotification,
};
