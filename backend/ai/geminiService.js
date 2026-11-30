const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');
const mammoth = require('mammoth');
const { PDFParse } = require('pdf-parse');
const { GoogleGenAI, Type, ThinkingLevel } = require('@google/genai');

// Muat .env dari folder backend terlebih dahulu, lalu fallback ke .env root workspace
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

// ==========================================
// KONFIGURASI AI (selaras dengan app.py + model Flash cepat)
// ==========================================
const MODEL_NAME = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.1-flash-lite';
const FAST_FLASH_MODEL = 'gemini-3.8-flash';
const TIMEOUT_MS = 15_000;
const MAX_RETRIES = 3;

const JOB_TYPES = ['Penuh waktu', 'Paruh waktu', 'Kontrak', 'Magang'];
const CATEGORIES = [
  'Teknologi Informasi',
  'Keuangan & Akuntansi',
  'Pemasaran & Penjualan',
  'Administrasi',
  'Pendidikan',
  'Kesehatan',
  'Lainnya',
];

function stepLog(nomor, total, pesan) {
  const ts = new Date().toTimeString().slice(0, 8);
  console.log(`${ts} | INFO    | [LANGKAH ${nomor}/${total}] ${pesan}`);
}

function infoLog(pesan) {
  const ts = new Date().toTimeString().slice(0, 8);
  console.log(`${ts} | INFO    | ${pesan}`);
}

function warnLog(pesan) {
  const ts = new Date().toTimeString().slice(0, 8);
  console.warn(`${ts} | WARNING | ${pesan}`);
}

function errLog(pesan) {
  const ts = new Date().toTimeString().slice(0, 8);
  console.error(`${ts} | ERROR   | ${pesan}`);
}

let aiClient = null;
function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { timeout: TIMEOUT_MS },
    });
  }
  return aiClient;
}

function isAiEnabled() {
  return Boolean(process.env.GEMINI_API_KEY);
}

// Antrean 1 request Gemini pada satu waktu (menjaga RPM free tier, setara demo.queue(1) di app.py)
let geminiQueue = Promise.resolve();
function enqueueGemini(task) {
  const run = geminiQueue.then(task, task);
  geminiQueue = run.catch(() => {});
  return run;
}

// Cache in-memory untuk menghemat kuota API
const _cvCache = new Map();     // sha256(cvText/buffer) -> CVData
const _posterCache = new Map(); // sha256(imageBuffer) -> PosterResult
const _matchCache = new Map();  // sha256(cvSig|jobSig) -> { score, matched_skills, missing_skills, summary }

function sha256(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ==========================================
// SKEMA OUTPUT TERSTRUKTUR GEMINI
// ==========================================
const CV_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    nama: { type: Type.STRING },
    keahlian: { type: Type.ARRAY, items: { type: Type.STRING } },
    pengalaman: { type: Type.ARRAY, items: { type: Type.STRING } },
    pendidikan: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['nama', 'keahlian', 'pengalaman', 'pendidikan'],
};

const POSTER_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    fields: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        company_name: { type: Type.STRING },
        location: { type: Type.STRING },
        job_type: { type: Type.STRING },
        category: { type: Type.STRING },
        contact_info: { type: Type.STRING },
        description: { type: Type.STRING },
        requirements: { type: Type.STRING },
      },
      required: [
        'title',
        'company_name',
        'location',
        'job_type',
        'category',
        'contact_info',
        'description',
        'requirements',
      ],
    },
    confidence: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.NUMBER },
        company_name: { type: Type.NUMBER },
        location: { type: Type.NUMBER },
        job_type: { type: Type.NUMBER },
        category: { type: Type.NUMBER },
        contact_info: { type: Type.NUMBER },
        description: { type: Type.NUMBER },
        requirements: { type: Type.NUMBER },
      },
      required: [
        'title',
        'company_name',
        'location',
        'job_type',
        'category',
        'contact_info',
        'description',
        'requirements',
      ],
    },
  },
  required: ['fields', 'confidence'],
};

const MATCH_BATCH_SCHEMA = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      id: { type: Type.INTEGER },
      skor: { type: Type.INTEGER },
      keahlian_cocok: { type: Type.ARRAY, items: { type: Type.STRING } },
      keahlian_kurang: { type: Type.ARRAY, items: { type: Type.STRING } },
      alasan: { type: Type.STRING },
    },
    required: ['id', 'skor', 'keahlian_cocok', 'keahlian_kurang', 'alasan'],
  },
};

// ==========================================
// PEMANGGIL GEMINI (TIMEOUT + RETRY + FALLBACK FLASH)
// ==========================================
function selectModelForAttempt(attempt) {
  if (attempt === 0) return MODEL_NAME;
  if (attempt === 1) return FALLBACK_MODEL;
  return FAST_FLASH_MODEL;
}

async function callGemini(contents, schema, retries = MAX_RETRIES) {
  const client = getClient();
  if (!client) {
    throw new Error('GEMINI_API_KEY belum terkonfigurasi di .env');
  }

  return enqueueGemini(async () => {
    const config = {
      responseMimeType: 'application/json',
      responseSchema: schema,
      // 'low' cukup untuk ekstraksi & penilaian cepat pada model flash
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      maxOutputTokens: 4096,
    };

    for (let attempt = 0; attempt < retries; attempt++) {
      const model = selectModelForAttempt(attempt);
      const started = Date.now();
      infoLog(`   ↳ Gemini: percobaan ${attempt + 1}/${retries}, model=${model}`);

      try {
        const response = await client.models.generateContent({
          model,
          contents,
          config,
        });

        const text = response?.text;
        if (!text) {
          throw new Error('Respons kosong (kemungkinan diblokir atau terpotong).');
        }

        const elapsed = ((Date.now() - started) / 1000).toFixed(1);
        infoLog(`   ↳ Gemini: respons diterima dalam ${elapsed} dtk (${text.length} karakter)`);
        return JSON.parse(text);
      } catch (err) {
        const elapsed = ((Date.now() - started) / 1000).toFixed(1);
        const status = err?.status || err?.code || '';
        warnLog(`   ↳ Gemini: error ${status} setelah ${elapsed} dtk: ${String(err?.message || err).slice(0, 200)}`);

        const isTransient =
          [429, 500, 503, 504].includes(Number(status)) ||
          /timeout|etimedout|econnreset|429|503|500|504|overloaded|unavailable/i.test(String(err?.message || ''));

        if (isTransient && attempt < retries - 1) {
          const waitSec = 2 ** attempt + Math.random();
          warnLog(`   ↳ Error sementara, menunggu ${waitSec.toFixed(1)} dtk lalu mencoba model fallback...`);
          await sleep(waitSec * 1000);
          continue;
        }
        throw err;
      }
    }
  });
}

// ==========================================
// FALLBACK DETERMINISTIK (jika API tidak tersedia)
// ==========================================
function norm(s) {
  return String(s || '').toLowerCase().trim();
}

function splitReq(t) {
  return String(t || '')
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function fallbackMatchResult(cv, job) {
  const reqs = splitReq(job.requirements);
  if (!cv || !reqs.length) return null;
  const text = norm(cv.extracted_text || '');
  const matched = reqs.filter((r) => text.includes(norm(r)));
  const missing = reqs.filter((r) => !text.includes(norm(r)));
  return {
    cv_id: cv.id,
    job_id: job.id,
    score: Math.round((matched.length / reqs.length) * 100),
    matched_skills: matched,
    missing_skills: missing,
    summary: `${matched.length} dari ${reqs.length} syarat sesuai dengan CV.`,
    used_ai: false,
  };
}

// ==========================================
// 1. EKSTRAKSI CV (PDF / DOCX -> Gemini CVData)
// ==========================================
async function extractRawTextFromFile(filePath, fileType) {
  const buffer = fs.readFileSync(filePath);
  const ext = norm(fileType).replace('.', '');

  if (ext === 'pdf') {
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      return { rawText: (result?.text || '').trim(), buffer, mimeType: 'application/pdf' };
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  if (ext === 'docx') {
    const result = await mammoth.extractRawText({ buffer });
    return {
      rawText: (result?.value || '').trim(),
      buffer,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  return { rawText: buffer.toString('utf8').trim(), buffer, mimeType: 'text/plain' };
}

function buildSearchableText(rawText, parsed) {
  if (!parsed) return rawText || '';
  const parts = [
    parsed.nama && parsed.nama !== 'Anonim' ? `Nama: ${parsed.nama}` : '',
    parsed.keahlian?.length ? `Keahlian: ${parsed.keahlian.join(', ')}` : '',
    parsed.pengalaman?.length ? `Pengalaman: ${parsed.pengalaman.join('; ')}` : '',
    parsed.pendidikan?.length ? `Pendidikan: ${parsed.pendidikan.join('; ')}` : '',
    rawText ? `Teks Asli: ${rawText.slice(0, 4000)}` : '',
  ].filter(Boolean);
  return parts.join('\n');
}

async function extractCvFromFile(filePath, fileType) {
  const total = 4;
  infoLog('=== EKSTRAKSI CV dimulai ===');
  stepLog(1, total, `Membaca berkas CV (${fileType})`);

  let rawText = '';
  let buffer = null;
  let mimeType = 'application/pdf';

  try {
    const extracted = await extractRawTextFromFile(filePath, fileType);
    rawText = extracted.rawText;
    buffer = extracted.buffer;
    mimeType = extracted.mimeType;
  } catch (err) {
    warnLog(`   ↳ Gagal ekstrak teks lokal (${fileType}): ${err.message}`);
    buffer = fs.readFileSync(filePath);
  }

  const cacheKey = rawText.length >= 30 ? sha256(rawText) : sha256(buffer);
  stepLog(2, total, `Cek cache (${rawText.length} karakter teks)`);

  if (_cvCache.has(cacheKey)) {
    infoLog('   ↳ Cache ditemukan, Gemini API tidak dipanggil');
    const cached = _cvCache.get(cacheKey);
    return {
      parsed_data: cached,
      extracted_text: buildSearchableText(rawText, cached),
      raw_text: rawText,
      used_ai: true,
      from_cache: true,
    };
  }

  if (!isAiEnabled()) {
    warnLog('   ↳ GEMINI_API_KEY tidak tersedia, memakai teks mentah CV');
    return {
      parsed_data: null,
      extracted_text: rawText || 'CV tanpa teks terbaca',
      raw_text: rawText,
      used_ai: false,
      from_cache: false,
    };
  }

  const prompt =
    "Ekstrak informasi CV berikut ke dalam JSON terstruktur. Jika nama tidak ada, isi 'Anonim'. " +
    'Tuliskan daftar keahlian teknis/non-teknis secara ringkas dan akurat.';

  try {
    stepLog(3, total, 'Memanggil Gemini Flash untuk ekstraksi CV');
    let contents;
    if (rawText.length >= 30) {
      contents = `${prompt}\nCV:\n${rawText.slice(0, 6000)}`;
    } else if (norm(fileType).includes('pdf') && buffer) {
      // Fallback multimodal untuk PDF hasil scan gambar
      contents = [
        { inlineData: { data: buffer.toString('base64'), mimeType } },
        prompt,
      ];
    } else {
      warnLog('   ↳ Teks CV terlalu sedikit untuk dianalisis AI');
      return {
        parsed_data: null,
        extracted_text: rawText || 'CV kosong',
        raw_text: rawText,
        used_ai: false,
        from_cache: false,
      };
    }

    const parsed = await callGemini(contents, CV_SCHEMA);
    stepLog(
      4,
      total,
      `Ekstraksi selesai (nama=${parsed.nama}, ${parsed.keahlian?.length || 0} keahlian)`
    );
    _cvCache.set(cacheKey, parsed);
    infoLog('=== EKSTRAKSI CV selesai ===');

    return {
      parsed_data: parsed,
      extracted_text: buildSearchableText(rawText, parsed),
      raw_text: rawText,
      used_ai: true,
      from_cache: false,
    };
  } catch (err) {
    errLog(`=== EKSTRAKSI CV GAGAL: ${err.message} ===`);
    return {
      parsed_data: null,
      extracted_text: rawText || 'CV diunggah (ekstraksi AI gagal sementara)',
      raw_text: rawText,
      used_ai: false,
      from_cache: false,
    };
  }
}

// ==========================================
// 2. SCAN POSTER MULTIMODAL (Gemini Vision)
// ==========================================
function normalizeChoice(value, allowed, fallback) {
  const v = norm(value);
  const exact = allowed.find((item) => norm(item) === v);
  if (exact) return exact;
  const partial = allowed.find((item) => v.includes(norm(item)) || norm(item).includes(v));
  return partial || fallback;
}

function clampConfidence(val, defaultVal = 0.7) {
  const num = Number(val);
  if (!Number.isFinite(num)) return defaultVal;
  return Math.max(0, Math.min(1, Number(num.toFixed(2))));
}

async function scanPosterImage(filePath, mimeType) {
  const total = 4;
  infoLog('=== SCAN POSTER dimulai ===');
  stepLog(1, total, 'Validasi & membaca file gambar poster');

  const buffer = fs.readFileSync(filePath);
  const key = sha256(buffer);

  stepLog(2, total, `Cek cache poster (${Math.round(buffer.length / 1024)} KB)`);
  if (_posterCache.has(key)) {
    infoLog('   ↳ Cache poster ditemukan');
    return _posterCache.get(key);
  }

  if (!isAiEnabled()) {
    throw new Error('GEMINI_API_KEY belum terkonfigurasi untuk pemindaian poster AI');
  }

  const prompt = [
    'Ekstrak informasi lowongan kerja dari gambar poster ini ke JSON terstruktur.',
    'Aturan pengisian fields:',
    '- title: Nama posisi/jabatan yang dicari.',
    '- company_name: Nama perusahaan/instansi. Jika tidak tertera, tulis "" dan beri confidence rendah (<0.6).',
    '- location: Kota/kabupaten/Remote. Jika tidak tertera, tulis "" dan beri confidence rendah (<0.6).',
    `- job_type: Harus pilih salah satu dari: ${JOB_TYPES.join(', ')}.`,
    `- category: Harus pilih salah satu dari: ${CATEGORIES.join(', ')}.`,
    '- contact_info: Email, nomor HP/WA, atau tautan cara melamar.',
    '- description: Ringkasan deskripsi pekerjaan & info penting dari poster (1-3 kalimat).',
    '- requirements: Daftar keahlian/kualifikasi utama dipisahkan koma secara ringkas (contoh: "figma, prototyping, ui/ux").',
    'Aturan confidence (0.0 sampai 1.0 untuk tiap field):',
    '- Beri >= 0.85 jika teks jelas tertulis di poster.',
    '- Beri < 0.75 jika teks buram, terpotong, tidak tertulis langsung, atau hasil tebakan.',
  ].join('\n');

  stepLog(3, total, 'Memanggil Gemini Vision Flash');
  const raw = await callGemini(
    [
      {
        inlineData: {
          data: buffer.toString('base64'),
          mimeType: mimeType || 'image/jpeg',
        },
      },
      prompt,
    ],
    POSTER_SCHEMA
  );

  const rawFields = raw?.fields || {};
  const rawConf = raw?.confidence || {};

  const fields = {
    title: String(rawFields.title || '').trim(),
    company_name: String(rawFields.company_name || '').trim(),
    location: String(rawFields.location || '').trim(),
    job_type: normalizeChoice(rawFields.job_type, JOB_TYPES, 'Penuh waktu'),
    category: normalizeChoice(rawFields.category, CATEGORIES, 'Lainnya'),
    contact_info: String(rawFields.contact_info || '').trim(),
    description: String(rawFields.description || '').trim(),
    requirements: String(rawFields.requirements || '').trim(),
  };

  const confidence = {
    title: clampConfidence(rawConf.title, fields.title ? 0.85 : 0.4),
    company_name: clampConfidence(rawConf.company_name, fields.company_name ? 0.8 : 0.4),
    location: clampConfidence(rawConf.location, fields.location ? 0.8 : 0.4),
    job_type: clampConfidence(rawConf.job_type, 0.8),
    category: clampConfidence(rawConf.category, 0.75),
    contact_info: clampConfidence(rawConf.contact_info, fields.contact_info ? 0.8 : 0.4),
    description: clampConfidence(rawConf.description, fields.description ? 0.85 : 0.5),
    requirements: clampConfidence(rawConf.requirements, fields.requirements ? 0.85 : 0.5),
  };

  stepLog(4, total, `Hasil: posisi='${fields.title}' (${fields.company_name || '-'})`);
  infoLog('=== SCAN POSTER selesai ===');

  const result = { fields, confidence, used_ai: true };
  _posterCache.set(key, result);
  return result;
}

// ==========================================
// 3. MATCHING & RANKING BATCH (1 panggilan Gemini untuk banyak pasangan)
// ==========================================
function serializeCvForPrompt(cv) {
  if (cv.parsed_data) {
    return {
      nama: cv.parsed_data.nama || 'Kandidat',
      keahlian: cv.parsed_data.keahlian || [],
      pengalaman: cv.parsed_data.pengalaman || [],
      pendidikan: cv.parsed_data.pendidikan || [],
    };
  }
  return {
    ringkasan_teks: String(cv.extracted_text || '').slice(0, 1500),
  };
}

function serializeJobForPrompt(job) {
  return {
    posisi: job.title,
    perusahaan: job.company_name,
    syarat: job.requirements,
    deskripsi: String(job.description || '').slice(0, 400),
  };
}

function getCvSignature(cv) {
  return sha256(
    JSON.stringify({
      id: cv.id,
      text: cv.extracted_text || '',
      parsed: cv.parsed_data || null,
    })
  );
}

function getJobSignature(job) {
  return sha256(
    JSON.stringify({
      id: job.id,
      title: job.title || '',
      requirements: job.requirements || '',
      description: job.description || '',
    })
  );
}

async function matchBatch(cvList, jobList, mode) {
  // mode='candidates': banyak CV vs 1 lowongan (jobList[0])
  // mode='jobs'      : 1 CV (cvList[0]) vs banyak lowongan
  const results = new Map();
  if (!cvList?.length || !jobList?.length) return results;

  const pairs =
    mode === 'candidates'
      ? cvList.map((cv, idx) => ({ idx, cv, job: jobList[0] }))
      : jobList.map((job, idx) => ({ idx, cv: cvList[0], job }));

  const uncached = [];
  for (const p of pairs) {
    if (!p.cv || !p.job || !splitReq(p.job.requirements).length) continue;
    const cacheKey = sha256(`${getCvSignature(p.cv)}|${getJobSignature(p.job)}`);
    if (_matchCache.has(cacheKey)) {
      results.set(p.idx, {
        cv_id: p.cv.id,
        job_id: p.job.id,
        ..._matchCache.get(cacheKey),
      });
    } else {
      uncached.push({ ...p, cacheKey });
    }
  }

  if (!uncached.length) {
    return results;
  }

  if (!isAiEnabled()) {
    for (const item of uncached) {
      results.set(item.idx, fallbackMatchResult(item.cv, item.job));
    }
    return results;
  }

  try {
    let prompt;
    if (mode === 'candidates') {
      const items = uncached.map((u) => ({ id: u.idx, cv: serializeCvForPrompt(u.cv) }));
      prompt = [
        'Nilai setiap kandidat terhadap lowongan kerja berikut.',
        'Aturan output per item:',
        '- id: sama persis dengan id kandidat pada input.',
        '- skor: bilangan bulat 0-100 yang mencerminkan kesesuaian keahlian & pengalaman.',
        '- keahlian_cocok: daftar skill/syarat dari lowongan yang sudah terpenuhi oleh CV kandidat.',
        '- keahlian_kurang: daftar skill/syarat dari lowongan yang belum terlihat di CV kandidat.',
        '- alasan: ringkasan 1 kalimat yang jelas dan objektif dalam Bahasa Indonesia.',
        `Lowongan: ${JSON.stringify(serializeJobForPrompt(jobList[0]))}`,
        `Kandidat: ${JSON.stringify(items)}`,
      ].join('\n');
    } else {
      const items = uncached.map((u) => ({ id: u.idx, lowongan: serializeJobForPrompt(u.job) }));
      prompt = [
        'Nilai kecocokan CV pelamar terhadap setiap lowongan kerja berikut.',
        'Aturan output per item:',
        '- id: sama persis dengan id lowongan pada input.',
        '- skor: bilangan bulat 0-100 yang mencerminkan kesesuaian keahlian & pengalaman.',
        '- keahlian_cocok: daftar skill/syarat dari lowongan yang sudah dimiliki pelamar.',
        '- keahlian_kurang: daftar skill/syarat dari lowongan yang belum tercantum di CV.',
        '- alasan: ringkasan 1 kalimat dalam Bahasa Indonesia (termasuk saran singkat bila ada skill kurang).',
        `CV: ${JSON.stringify(serializeCvForPrompt(cvList[0]))}`,
        `Lowongan: ${JSON.stringify(items)}`,
      ].join('\n');
    }

    infoLog(`=== MATCH BATCH '${mode}' (${uncached.length} item uncached, prompt ${prompt.length} karakter) ===`);
    const rows = await callGemini(prompt, MATCH_BATCH_SCHEMA);
    const byId = new Map((Array.isArray(rows) ? rows : []).map((r) => [r.id, r]));

    for (const item of uncached) {
      const row = byId.get(item.idx);
      if (row) {
        const entry = {
          score: Math.max(0, Math.min(100, Math.round(Number(row.skor) || 0))),
          matched_skills: Array.isArray(row.keahlian_cocok) ? row.keahlian_cocok : [],
          missing_skills: Array.isArray(row.keahlian_kurang) ? row.keahlian_kurang : [],
          summary: String(row.alasan || '-'),
          used_ai: true,
        };
        _matchCache.set(item.cacheKey, entry);
        results.set(item.idx, {
          cv_id: item.cv.id,
          job_id: item.job.id,
          ...entry,
        });
      } else {
        results.set(item.idx, fallbackMatchResult(item.cv, item.job));
      }
    }
    infoLog(`=== MATCH BATCH '${mode}' selesai (${byId.size}/${uncached.length} dinilai AI) ===`);
  } catch (err) {
    warnLog(`=== MATCH BATCH '${mode}' fallback (${err.message}) ===`);
    for (const item of uncached) {
      results.set(item.idx, fallbackMatchResult(item.cv, item.job));
    }
  }

  return results;
}

async function matchSingle(cv, job) {
  if (!cv || !job) return null;
  const map = await matchBatch([cv], [job], 'jobs');
  return map.get(0) || null;
}

module.exports = {
  MODEL_NAME,
  FALLBACK_MODEL,
  FAST_FLASH_MODEL,
  isAiEnabled,
  extractCvFromFile,
  scanPosterImage,
  matchBatch,
  matchSingle,
  fallbackMatchResult,
};
