const path = require('path');
const multer = require('multer');

const UPLOADS_DIR = path.resolve(__dirname, '../uploads');
const MAX_FILE_SIZE = 2 * 1024 * 1024; // 2 MB

const CV_EXTS = new Set(['.pdf', '.docx']);
const CV_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream', // beberapa browser/OS mengirim octet-stream untuk docx
]);

const POSTER_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const POSTER_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const uploadCv = multer({
  dest: UPLOADS_DIR,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!CV_EXTS.has(ext) || !CV_MIMES.has(file.mimetype)) {
      const err = new Error('Format CV harus PDF atau DOCX');
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
});

const uploadPoster = multer({
  dest: UPLOADS_DIR,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!POSTER_EXTS.has(ext) || !POSTER_MIMES.has(file.mimetype)) {
      const err = new Error('Poster harus berupa gambar JPG, PNG, atau WEBP');
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
});

function handleUploadError(err, req, res, next) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ message: 'Ukuran file maksimal 2 MB' });
    }
    return res.status(400).json({ message: `Gagal mengunggah file: ${err.message}` });
  }
  return next(err);
}

module.exports = {
  UPLOADS_DIR,
  uploadCv,
  uploadPoster,
  handleUploadError,
};
