const jwt = require('jsonwebtoken');
const { queryOne } = require('../db');
const { asyncHandler } = require('../utils/helpers');

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'dev_secret' || process.env.JWT_SECRET === 'ganti_dengan_secret_anda') {
  console.warn('[SECURITY] JWT_SECRET masih menggunakan nilai default. Ganti dengan secret acak yang kuat di backend/.env untuk produksi.');
}

async function optionalUserFromHeader(req) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    return await queryOne(
      'SELECT id, role, email, full_name, phone, address, education, skills, summary FROM users WHERE id = ?',
      [payload.id]
    );
  } catch {
    return null;
  }
}

const authMiddleware = asyncHandler(async (req, res, next) => {
  const auth = req.headers.authorization?.split(' ')[1];
  if (!auth) return res.status(401).json({ message: 'Token diperlukan' });
  try {
    const payload = jwt.verify(auth, JWT_SECRET);
    const user = await queryOne(
      'SELECT id, role, email, full_name, phone, address, education, skills, summary FROM users WHERE id = ?',
      [payload.id]
    );
    if (!user) return res.status(401).json({ message: 'User tidak ditemukan' });
    req.user = user;
    next();
  } catch (e) {
    return res.status(401).json({ message: e.message });
  }
});

const requireRole = (role) => (req, res, next) => {
  if (!req.user || req.user.role !== role) {
    return res.status(403).json({ message: 'Akses ditolak' });
  }
  next();
};

module.exports = {
  JWT_SECRET,
  optionalUserFromHeader,
  authMiddleware,
  requireRole,
};
