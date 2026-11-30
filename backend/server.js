const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const {
  MODEL_NAME,
  FALLBACK_MODEL,
  FAST_FLASH_MODEL,
  isAiEnabled,
  extractCvFromFile,
  scanPosterImage,
  matchBatch,
  matchSingle,
} = require('./ai/geminiService');

const app = express();
const PORT = process.env.PORT || 8000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret';

app.use(cors());
app.use(express.json());
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ---- In-memory DB (seed selaras dengan mockApi & app.py) ----
let DB = null;
function seed() {
  const now = Date.now();
  const day = 86400000;
  const users = [
    { id: 'u1', role: 'company', email: 'hrd@nusantara.test', password: bcrypt.hashSync('password123', 10), full_name: 'Rina HRD', phone: '0274-000000' },
    { id: 'u2', role: 'seeker', email: 'pelamar@test.test', password: bcrypt.hashSync('password123', 10), full_name: 'Pelamar Demo', phone: '08123456789' },
    { id: 'u3', role: 'seeker', email: 'rina@test.test', password: bcrypt.hashSync('password123', 10), full_name: 'Rina Pratiwi', phone: '08111111111' },
    { id: 'u4', role: 'seeker', email: 'budi@test.test', password: bcrypt.hashSync('password123', 10), full_name: 'Budi Santoso', phone: '08222222222' },
  ];
  const companies = [
    {
      id: 'co1',
      user_id: 'u1',
      name: 'PT Nusantara Digital Indonesia',
      industry: 'Teknologi Informasi',
      address: 'Yogyakarta',
      description: 'Perusahaan pengembang perangkat lunak.',
    },
  ];
  const job = (id, title, location, job_type, category, requirements, description, createdAgo, extra = {}) => ({
    id,
    company_id: 'co1',
    company_name: 'PT Nusantara Digital Indonesia',
    source: 'internal',
    title,
    description,
    requirements,
    location,
    job_type,
    category,
    contact_info: 'hrd@nusantara.test',
    external_url: null,
    status: 'aktif',
    created_at: now - day * createdAgo,
    ...extra,
  });
  const jobs = [
    job('j1', 'Front-end Developer', 'Yogyakarta', 'Penuh waktu', 'Teknologi Informasi', 'react, javascript, tailwind css, git', 'Membangun antarmuka web modern dengan React dan Tailwind CSS.', 2),
    job('j2', 'Back-end Developer', 'Remote', 'Kontrak', 'Teknologi Informasi', 'node.js, sql, docker', 'Mengembangkan REST API dan manajemen basis data.', 5),
    job('j3', 'Magang Quality Assurance', 'Sleman', 'Magang', 'Teknologi Informasi', 'testing, sql', 'Menguji fungsionalitas aplikasi web dan mobile.', 8),
    job('j4', 'Customer Service', 'Jakarta', 'Penuh waktu', 'Administrasi', 'komunikasi, microsoft excel', 'Lowongan dari situs mitra eksternal.', 3, {
      company_id: null,
      company_name: 'PT Contoh Eksternal',
      source: 'external',
      external_url: 'https://example.com/job/customer-service',
      contact_info: '',
    }),
    job('j5', 'Frontend Developer (React)', 'Jakarta / Hybrid', 'Penuh waktu', 'Teknologi Informasi', 'react, tailwind css, javascript es6', 'Lowongan eksternal Karir.com: Menguasai React, Tailwind CSS, JavaScript ES6, pengalaman 1 tahun.', 1, {
      company_id: null,
      company_name: 'Mitra Karir.com',
      source: 'external',
      external_url: 'https://example.com/job/frontend-react',
      contact_info: '',
    }),
    job('j6', 'Data Scientist Intern', 'Remote', 'Magang', 'Teknologi Informasi', 'python, machine learning, sql, visualisasi data', 'Lowongan eksternal TechInAsia: Mahir Python, dasar Machine Learning, SQL, dan visualisasi data.', 4, {
      company_id: null,
      company_name: 'Mitra TechInAsia',
      source: 'external',
      external_url: 'https://example.com/job/data-scientist-intern',
      contact_info: '',
    }),
  ];
  const cv = (id, user_id, file_name, file_type, text, parsed_data) => ({
    id,
    user_id,
    file_name,
    file_type,
    extracted_text: text,
    parsed_data,
    uploaded_at: now - day * 3,
  });
  const cvs = [
    cv('cv1', 'u2', 'CV_Pelamar_Demo.pdf', 'pdf', 'react javascript sql html css', {
      nama: 'Pelamar Demo',
      keahlian: ['React', 'JavaScript', 'SQL', 'HTML', 'CSS'],
      pengalaman: ['Junior Web Developer (1 tahun)'],
      pendidikan: ['S1 Teknik Informatika'],
    }),
    cv('cv2', 'u3', 'CV_Rina.pdf', 'pdf', 'react javascript tailwind css git', {
      nama: 'Rina Pratiwi',
      keahlian: ['React', 'JavaScript', 'Tailwind CSS', 'Git'],
      pengalaman: ['Frontend Developer Intern (6 bulan)'],
      pendidikan: ['S1 Teknologi Informasi'],
    }),
    cv('cv3', 'u4', 'CV_Budi.docx', 'docx', 'php mysql laravel', {
      nama: 'Budi Santoso',
      keahlian: ['PHP', 'MySQL', 'Laravel'],
      pengalaman: ['Backend PHP Developer (1 tahun)'],
      pendidikan: ['D3 Manajemen Informatika'],
    }),
  ];
  const application = (id, user_id, cv_id, match_score, status) => ({
    id,
    job_id: 'j1',
    user_id,
    cv_id,
    status,
    match_score,
    applied_at: now - day,
  });
  const applications = [
    application('a1', 'u4', 'cv3', 0, 'Dikirim'),
    application('a2', 'u3', 'cv2', 100, 'Ditinjau'),
    application('a3', 'u2', 'cv1', 50, 'Dikirim'),
  ];
  return { users, companies, jobs, cvs, applications, poster_scans: [] };
}

function loadDB() {
  if (!DB) DB = seed();
}
function saveDB() {
  /* in-memory */
}

// ---- Helper utilities ----
function norm(s) {
  return String(s || '').toLowerCase().trim();
}
function latestCv(userId) {
  const list = DB.cvs.filter((c) => c.user_id === userId).sort((a, b) => b.uploaded_at - a.uploaded_at);
  return list[0] || null;
}

function optionalUserFromHeader(req) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    return DB.users.find((u) => u.id === payload.id) || null;
  } catch {
    return null;
  }
}

function authMiddleware(req, res, next) {
  const auth = req.headers.authorization?.split(' ')[1];
  if (!auth) return res.status(401).json({ message: 'Token diperlukan' });
  try {
    const payload = jwt.verify(auth, JWT_SECRET);
    const user = DB.users.find((u) => u.id === payload.id);
    if (!user) throw new Error('User tidak ditemukan');
    req.user = user;
    next();
  } catch (e) {
    return res.status(401).json({ message: e.message });
  }
}

// ---- Multer config for uploads ----
const upload = multer({
  dest: path.join(__dirname, 'uploads'),
  limits: { fileSize: 2 * 1024 * 1024 },
});

// ---- Health check ----
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    ai_enabled: isAiEnabled(),
    model: MODEL_NAME,
    fallback_models: [FALLBACK_MODEL, FAST_FLASH_MODEL],
  });
});

// ---- Auth routes ----
app.post('/api/auth/register', (req, res) => {
  loadDB();
  const { role, email, password, full_name, phone, company_name, industry, address } = req.body;
  const normEmail = email.trim().toLowerCase();
  if (DB.users.some((u) => u.email === normEmail)) return res.status(400).json({ message: 'Email sudah terdaftar' });
  const user = { id: uuidv4(), role, email: normEmail, password: bcrypt.hashSync(password, 10), full_name, phone: phone || '' };
  DB.users.push(user);
  if (role === 'company') {
    DB.companies.push({ id: uuidv4(), user_id: user.id, name: company_name, industry: industry || '', address: address || '', description: '' });
  }
  const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: '7d' });
  saveDB();
  res.json({
    token,
    user: {
      id: user.id,
      role: user.role,
      email: user.email,
      full_name: user.full_name,
      phone: user.phone,
      company: role === 'company' ? DB.companies.find((c) => c.user_id === user.id) : null,
    },
  });
});

app.post('/api/auth/login', (req, res) => {
  loadDB();
  const { email, password } = req.body;
  const normEmail = email.trim().toLowerCase();
  const u = DB.users.find((x) => x.email === normEmail && bcrypt.compareSync(password, x.password));
  if (!u) return res.status(400).json({ message: 'Email atau password salah' });
  const token = jwt.sign({ id: u.id }, JWT_SECRET, { expiresIn: '7d' });
  res.json({
    token,
    user: {
      id: u.id,
      role: u.role,
      email: u.email,
      full_name: u.full_name,
      phone: u.phone,
      company: u.role === 'company' ? DB.companies.find((c) => c.user_id === u.id) : null,
    },
  });
});

app.get('/api/auth/me', authMiddleware, (req, res) => {
  const user = req.user;
  const company = user.role === 'company' ? DB.companies.find((c) => c.user_id === user.id) : null;
  res.json({ id: user.id, role: user.role, email: user.email, full_name: user.full_name, phone: user.phone, company });
});

// ---- Profile ----
app.get('/api/profile', authMiddleware, (req, res) => {
  const u = req.user;
  if (u.role === 'company') {
    const c = DB.companies.find((c) => c.user_id === u.id);
    return res.json({
      full_name: u.full_name,
      phone: u.phone,
      email: u.email,
      company_name: c?.name,
      industry: c?.industry,
      address: c?.address,
      description: c?.description,
    });
  }
  res.json({ full_name: u.full_name, phone: u.phone, email: u.email });
});

app.put('/api/profile', authMiddleware, (req, res) => {
  const u = req.user;
  const p = req.body;
  u.full_name = p.full_name;
  u.phone = p.phone || '';
  if (u.role === 'company') {
    const c = DB.companies.find((c) => c.user_id === u.id);
    if (c) {
      c.name = p.company_name;
      c.industry = p.industry || '';
      c.address = p.address || '';
      c.description = p.description || '';
    }
  }
  saveDB();
  res.json({ message: 'Profile updated' });
});

// ---- CV (Ekstraksi PDF/DOCX + Gemini CVData) ----
app.get('/api/cvs', authMiddleware, (req, res) => {
  loadDB();
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const list = DB.cvs
    .filter((c) => c.user_id === req.user.id)
    .sort((a, b) => b.uploaded_at - a.uploaded_at)
    .map(({ extracted_text, ...c }) => c);
  res.json(list);
});

app.post('/api/cvs', authMiddleware, upload.single('file'), async (req, res) => {
  loadDB();
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const file = req.file;
  if (!file) return res.status(400).json({ message: 'Berkas CV wajib diunggah' });

  const fileType = path.extname(file.originalname).toLowerCase().replace('.', '');
  try {
    const extraction = await extractCvFromFile(file.path, fileType);
    const newCv = {
      id: uuidv4(),
      user_id: req.user.id,
      file_name: file.originalname,
      file_type: fileType,
      extracted_text: extraction.extracted_text,
      parsed_data: extraction.parsed_data,
      uploaded_at: Date.now(),
    };
    DB.cvs.push(newCv);
    saveDB();
    res.json({
      message: extraction.used_ai ? 'CV diunggah dan berhasil diekstrak oleh AI' : 'CV uploaded',
      cv: {
        id: newCv.id,
        file_name: newCv.file_name,
        file_type: newCv.file_type,
        parsed_data: newCv.parsed_data,
        uploaded_at: newCv.uploaded_at,
      },
    });
  } catch (err) {
    res.status(500).json({ message: `Gagal memproses CV: ${err.message}` });
  }
});

app.delete('/api/cvs/:id', authMiddleware, (req, res) => {
  loadDB();
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const { id } = req.params;
  if (DB.applications.some((a) => a.cv_id === id)) {
    return res.status(400).json({ message: 'CV ini dipakai pada lamaran dan tidak bisa dihapus' });
  }
  DB.cvs = DB.cvs.filter((c) => !(c.id === id && c.user_id === req.user.id));
  saveDB();
  res.json({ message: 'CV dihapus' });
});

// ---- Jobs (search + AI batch recommendation) ----
app.get('/api/jobs', async (req, res) => {
  loadDB();
  const u = optionalUserFromHeader(req);
  const cv = u && u.role === 'seeker' ? latestCv(u.id) : null;
  const { q = '', location = '', job_type = '', category = '', sort_by = 'terbaru' } = req.query;
  const s = norm(q);

  const filtered = DB.jobs
    .filter((j) => j.status === 'aktif' && j.source !== 'poster')
    .filter((j) => !s || [j.title, j.company_name, j.requirements].some((t) => norm(t).includes(s)))
    .filter((j) => !location || norm(j.location).includes(norm(location)))
    .filter((j) => !job_type || j.job_type === job_type)
    .filter((j) => !category || j.category === category);

  let matchMap = new Map();
  if (cv && filtered.length) {
    matchMap = await matchBatch([cv], filtered, 'jobs');
  }

  const rows = filtered.map((j, idx) => ({
    ...j,
    match_score: cv ? (matchMap.get(idx)?.score ?? null) : null,
  }));

  const sorted =
    sort_by === 'skor' && cv
      ? rows.sort((a, b) => (b.match_score ?? -1) - (a.match_score ?? -1))
      : rows.sort((a, b) => b.created_at - a.created_at);

  res.json(sorted);
});

app.get('/api/jobs/:id', async (req, res) => {
  loadDB();
  const job = DB.jobs.find((j) => j.id === req.params.id);
  if (!job) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });

  const u = optionalUserFromHeader(req);
  const seeker = u && u.role === 'seeker' ? u : null;
  let match = null;
  if (seeker) {
    const cv = latestCv(seeker.id);
    match = cv ? await matchSingle(cv, job) : null;
  }

  const applied = Boolean(seeker && DB.applications.some((a) => a.job_id === job.id && a.user_id === seeker.id));
  res.json({ ...job, match, applied });
});

// ---- Company CRUD ----
app.get('/api/company/jobs', authMiddleware, (req, res) => {
  loadDB();
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = DB.companies.find((c) => c.user_id === req.user.id);
  const list = DB.jobs
    .filter((j) => j.company_id === comp.id)
    .sort((a, b) => b.created_at - a.created_at)
    .map((j) => ({ ...j, applicant_count: DB.applications.filter((a) => a.job_id === j.id).length }));
  res.json(list);
});

app.get('/api/company/jobs/:id', authMiddleware, (req, res) => {
  loadDB();
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = DB.companies.find((c) => c.user_id === req.user.id);
  const job = DB.jobs.find((j) => j.id === req.params.id && j.company_id === comp.id);
  if (!job) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });
  res.json(job);
});

app.post('/api/company/jobs', authMiddleware, (req, res) => {
  loadDB();
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = DB.companies.find((c) => c.user_id === req.user.id);
  const p = req.body;
  const job = { ...p, id: uuidv4(), company_id: comp.id, company_name: comp.name, source: 'internal', external_url: null, created_at: Date.now() };
  DB.jobs.push(job);
  saveDB();
  res.json(job);
});

app.put('/api/company/jobs/:id', authMiddleware, (req, res) => {
  loadDB();
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = DB.companies.find((c) => c.user_id === req.user.id);
  const job = DB.jobs.find((j) => j.id === req.params.id && j.company_id === comp.id);
  if (!job) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });
  Object.assign(job, req.body);
  saveDB();
  res.json(job);
});

app.delete('/api/company/jobs/:id', authMiddleware, (req, res) => {
  loadDB();
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = DB.companies.find((c) => c.user_id === req.user.id);
  DB.jobs = DB.jobs.filter((j) => !(j.id === req.params.id && j.company_id === comp.id));
  DB.applications = DB.applications.filter((a) => a.job_id !== req.params.id);
  saveDB();
  res.json({ message: 'Job dihapus' });
});

// ---- Applications & AI Candidate Ranking ----
app.post('/api/jobs/:id/apply', authMiddleware, async (req, res) => {
  loadDB();
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const job = DB.jobs.find((j) => j.id === req.params.id);
  if (!job) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });
  if (job.source !== 'internal' || job.status !== 'aktif') return res.status(400).json({ message: 'Lowongan ini tidak menerima lamaran' });
  if (DB.applications.some((a) => a.job_id === job.id && a.user_id === req.user.id)) return res.status(400).json({ message: 'Kamu sudah melamar lowongan ini' });

  const { cv_id } = req.body;
  const cv = DB.cvs.find((c) => c.id === cv_id && c.user_id === req.user.id);
  if (!cv) return res.status(400).json({ message: 'Pilih CV terlebih dahulu' });

  const match = await matchSingle(cv, job);
  DB.applications.push({
    id: uuidv4(),
    job_id: job.id,
    user_id: req.user.id,
    cv_id,
    status: 'Dikirim',
    match_score: match?.score ?? 0,
    applied_at: Date.now(),
  });
  saveDB();
  res.json({ message: 'Lamaran berhasil' });
});

app.get('/api/applications/me', authMiddleware, (req, res) => {
  loadDB();
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const list = DB.applications
    .filter((a) => a.user_id === req.user.id)
    .sort((a, b) => b.applied_at - a.applied_at)
    .map((a) => {
      const j = DB.jobs.find((j) => j.id === a.job_id) || {};
      return {
        ...a,
        job_title: j.title || '(DIHAPUS)',
        company_name: j.company_name || '-',
        cv_file_name: (DB.cvs.find((c) => c.id === a.cv_id) || {}).file_name || '-',
      };
    });
  res.json(list);
});

app.get('/api/company/jobs/:id/applicants', authMiddleware, async (req, res) => {
  loadDB();
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const comp = DB.companies.find((c) => c.user_id === req.user.id);
  const job = DB.jobs.find((j) => j.id === req.params.id && j.company_id === comp.id);
  if (!job) return res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan' });

  const jobApps = DB.applications.filter((a) => a.job_id === job.id);
  const appWithCvs = jobApps.map((a) => ({
    app: a,
    seeker: DB.users.find((u) => u.id === a.user_id),
    cv: DB.cvs.find((c) => c.id === a.cv_id),
  }));

  const validCvIndices = [];
  const validCvs = [];
  appWithCvs.forEach((item, idx) => {
    if (item.cv) {
      validCvIndices.push(idx);
      validCvs.push(item.cv);
    }
  });

  const batchResults = validCvs.length ? await matchBatch(validCvs, [job], 'candidates') : new Map();
  const matchByAppIdx = new Map();
  validCvIndices.forEach((appIdx, cvIdx) => {
    matchByAppIdx.set(appIdx, batchResults.get(cvIdx) || null);
  });

  const applicants = appWithCvs
    .map((item, idx) => {
      const match = matchByAppIdx.get(idx) || null;
      if (match) item.app.match_score = match.score;
      return {
        ...item.app,
        cv_file_name: item.cv?.file_name || '-',
        applicant: {
          full_name: item.seeker?.full_name || 'Kandidat',
          email: item.seeker?.email || '-',
          phone: item.seeker?.phone || '',
        },
        match,
      };
    })
    .sort((a, b) => (b.match_score ?? 0) - (a.match_score ?? 0) || a.applied_at - b.applied_at);

  res.json({ job, applicants });
});

app.patch('/api/applications/:id/status', authMiddleware, (req, res) => {
  loadDB();
  if (req.user.role !== 'company') return res.status(403).json({ message: 'Akses ditolak' });
  const { status } = req.body;
  const appIdx = DB.applications.findIndex((a) => a.id === req.params.id);
  if (appIdx === -1) return res.status(404).json({ message: 'Lamaran tidak ditemukan' });
  DB.applications[appIdx].status = status;
  saveDB();
  res.json({ message: 'Status diupdate' });
});

// ---- Poster Scan (Gemini Vision AI) ----
app.post('/api/poster/scan', authMiddleware, upload.single('file'), async (req, res) => {
  loadDB();
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  if (!req.file) return res.status(400).json({ message: 'Gambar poster wajib diunggah' });

  try {
    const { fields, confidence } = await scanPosterImage(req.file.path, req.file.mimetype);
    const scan = {
      id: uuidv4(),
      user_id: req.user.id,
      file_path: req.file.path,
      fields,
      confidence,
      status: 'pending',
      created_at: Date.now(),
    };
    DB.poster_scans.push(scan);
    saveDB();
    res.json({ scan_id: scan.id, fields: scan.fields, confidence: scan.confidence });
  } catch (err) {
    res.status(500).json({ message: `Gagal memindai poster dengan AI: ${err.message}` });
  }
});

app.post('/api/poster/scans/:id/confirm', authMiddleware, (req, res) => {
  loadDB();
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const scan = DB.poster_scans.find((s) => s.id === req.params.id && s.user_id === req.user.id);
  if (!scan) return res.status(404).json({ message: 'Scan tidak ditemukan' });
  const fields = req.body;
  const newJob = {
    id: uuidv4(),
    company_id: null,
    company_name: fields.company_name || 'External',
    source: 'poster',
    title: fields.title,
    description: fields.description,
    requirements: fields.requirements,
    location: fields.location,
    job_type: fields.job_type,
    category: fields.category,
    contact_info: fields.contact_info,
    external_url: null,
    status: 'aktif',
    created_at: Date.now(),
  };
  DB.jobs.push(newJob);
  scan.status = 'confirmed';
  scan.job_id = newJob.id;
  saveDB();
  res.json({ message: 'Poster confirmed', job_id: newJob.id });
});

app.get('/api/poster/scans', authMiddleware, async (req, res) => {
  loadDB();
  if (req.user.role !== 'seeker') return res.status(403).json({ message: 'Akses ditolak' });
  const cv = latestCv(req.user.id);
  const confirmedScans = DB.poster_scans
    .filter((s) => s.user_id === req.user.id && s.status === 'confirmed')
    .sort((a, b) => b.created_at - a.created_at);

  const scanJobs = confirmedScans.map((s) => DB.jobs.find((j) => j.id === s.job_id)).filter(Boolean);
  const matchMap = cv && scanJobs.length ? await matchBatch([cv], scanJobs, 'jobs') : new Map();

  let jobIdx = 0;
  const list = confirmedScans.map((s) => {
    const job = DB.jobs.find((j) => j.id === s.job_id) || null;
    let match = null;
    if (job) {
      match = cv ? matchMap.get(jobIdx) || null : null;
      jobIdx++;
    }
    return {
      id: s.id,
      status: s.status,
      scanned_at: s.created_at,
      job,
      match,
      match_score: match ? match.score : null,
    };
  });

  res.json(list);
});

app.delete('/api/poster/scans/:id', authMiddleware, (req, res) => {
  loadDB();
  const idx = DB.poster_scans.findIndex((s) => s.id === req.params.id && s.user_id === req.user.id);
  if (idx === -1) return res.status(404).json({ message: 'Scan tidak ditemukan' });
  const scan = DB.poster_scans[idx];
  if (scan.job_id) {
    DB.jobs = DB.jobs.filter((j) => j.id !== scan.job_id);
  }
  DB.poster_scans.splice(idx, 1);
  saveDB();
  res.json({ message: 'Scan dihapus' });
});

app.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
  console.log(
    `Gemini AI: ${isAiEnabled() ? 'AKTIF' : 'NONAKTIF (fallback)'} | model=${MODEL_NAME} | fallback=${FALLBACK_MODEL}, ${FAST_FLASH_MODEL}`
  );
});
