const path = require('path');
const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const { testConnection } = require('./db');
const { MODEL_NAME, FALLBACK_MODEL, FAST_FLASH_MODEL, isAiEnabled } = require('./ai/geminiService');
const { asyncHandler } = require('./utils/helpers');
const { handleUploadError } = require('./middleware/upload');

const authRoutes = require('./routes/auth');
const cvRoutes = require('./routes/cvs');
const jobRoutes = require('./routes/jobs');
const applicationRoutes = require('./routes/applications');
const posterRoutes = require('./routes/posters');

const app = express();

const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      const err = new Error('Origin tidak diizinkan oleh kebijakan CORS');
      err.status = 403;
      return callback(err);
    },
  })
);
app.use(express.json({ limit: '1mb' }));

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

// ---- API Routes ----
app.use('/api', authRoutes);
app.use('/api', cvRoutes);
app.use('/api', jobRoutes);
app.use('/api', applicationRoutes);
app.use('/api', posterRoutes);

// ---- Error Handlers ----
app.use(handleUploadError);
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) {
    console.error('Server error:', err);
  }
  res.status(status).json({ message: err.message || 'Terjadi kesalahan pada server' });
});

module.exports = app;
