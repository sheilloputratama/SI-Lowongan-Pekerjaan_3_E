const app = require('./app');
const { ensureSchema } = require('./db/migrate');
const { seedIfEmpty } = require('./db/seed');
const { MODEL_NAME, FALLBACK_MODEL, FAST_FLASH_MODEL, isAiEnabled } = require('./ai/geminiService');

const PORT = process.env.PORT || 8000;

async function startServer() {
  try {
    await ensureSchema();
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
