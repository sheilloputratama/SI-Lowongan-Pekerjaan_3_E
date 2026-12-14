# SI Lowongan Kerja

Sistem Informasi Lowongan Kerja berbasis web dengan integrasi analisis kecocokan CV dan pemindaian poster berbasis **Gemini AI**, serta penyimpanan persisten menggunakan **MySQL**. Proyek dibangun dengan arsitektur terpisah antara **Frontend** dan **Backend**:

```
SI-Lowongan-Pekerjaan_3_E/
├─ frontend/          ← React 18 + Vite + Tailwind CSS (UI/UX sesuai Figma)
│   ├─ src/
│   │   ├─ api/        (client.js, mockApi.js, realApi.js)
│   │   ├─ components/ (ChangePasswordCard, Footer, JobFields, Navbar, ProfileForm, ProtectedRoute, ui)
│   │   ├─ context/    (AuthContext.jsx)
│   │   └─ pages/      (Home, JobSearch, JobDetail, Login, Register, seeker/*, company/*)
│   ├─ index.html
│   ├─ package.json
│   ├─ vite.config.js
│   └─ .env.example
├─ backend/           ← Node.js + Express + MySQL (REST API Modular + Gemini AI)
│   ├─ ai/             (geminiService.js)
│   ├─ db/             (index.js, schema.sql, migrate.js, seed.js)
│   ├─ middleware/     (auth.js, rateLimit.js, upload.js)
│   ├─ routes/         (applications.js, auth.js, cvs.js, jobs.js, posters.js)
│   ├─ tests/          (api.test.js)
│   ├─ utils/          (helpers.js)
│   ├─ uploads/
│   ├─ app.js
│   ├─ server.js
│   ├─ package.json
│   └─ .env.example
├─ README.md
├─ .gitignore
├─ erd_7tabel .drawio
└─ usecase.puml
```

---

## Cara Menjalankan

Pastikan **MySQL** (misalnya melalui **Laragon** atau MySQL Server lokal) sudah berjalan terlebih dahulu di port `3306`, lalu jalankan Frontend dan Backend di **2 terminal terpisah**.

### 1. Database MySQL & Backend (REST API Server)

Impor skema awal database MySQL (sekali saja saat setup pertama):

```powershell
# Contoh menggunakan MySQL pada Laragon (sesuaikan path bila berbeda)
D:\laragon\bin\mysql\mysql-8.0.30-winx64\bin\mysql.exe -u root < backend\db\schema.sql
```

Lalu siapkan dan jalankan backend:

```powershell
cd backend
copy .env.example .env         # sesuaikan DB_*, JWT_SECRET, dan GEMINI_API_KEY
npm install
npm run migrate                # opsional: migrasi kolom/tabel tambahan secara idempoten
npm run seed                   # opsional: isi data demo bila tabel users masih kosong
npm run dev                    # berjalan di http://localhost:8000
```

> Saat `npm run dev` dijalankan, `server.js` juga otomatis menjalankan `ensureSchema()` dan `seedIfEmpty()` jika tabel masih kosong.

Variabel konfigurasi `backend/.env`:
| Variabel | Default | Keterangan |
|---|---|---|
| `PORT` | `8000` | Port server Express |
| `JWT_SECRET` | `ganti_dengan_secret_anda` | Secret key untuk enkripsi token JWT |
| `CORS_ORIGIN` | `http://localhost:5173` | Daftar origin frontend yang diizinkan (pisahkan dengan koma) |
| `GEMINI_API_KEY` | *(kosong)* | API Key Google Gemini (jika kosong, AI otomatis memakai mode *fallback*) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Model utama Gemini AI |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.1-flash-lite` | Model cadangan saat model utama sibuk |
| `DB_HOST` | `127.0.0.1` | Host server MySQL |
| `DB_PORT` | `3306` | Port MySQL |
| `DB_USER` | `root` | Username MySQL |
| `DB_PASSWORD` | *(kosong)* | Password MySQL (default Laragon kosong) |
| `DB_NAME` | `si_lowongan_kerja` | Nama database MySQL |

### 2. Frontend (UI Web)

```powershell
cd frontend
copy .env.example .env         # pastikan VITE_API_URL=http://localhost:8000/api terisi
npm install
npm run dev                    # buka http://localhost:5173
```

> **Mode Mock vs Mode Backend Asli:**
> - Jika `VITE_API_URL` di `frontend/.env` dikosongkan, frontend berjalan mandiri dalam **Mode Mock** (data demo tersimpan di `localStorage`, tanpa koneksi MySQL/Gemini AI).
> - Jika diisi `VITE_API_URL=http://localhost:8000/api`, frontend terhubung penuh ke REST API backend Express + MySQL.

### 3. Pengujian Otomatis Backend

```powershell
cd backend
npm test
```

---

### Akun Uji Coba Demo

Tersedia akun demo siap pakai (password: `password123`):
| Role | Email | Password | Hak Akses |
|---|---|---|---|
| **Pencari Kerja** | `pelamar@test.test` | `password123` | Cari lowongan, simpan bookmark, kelola & unduh CV, lamar pekerjaan, scan poster AI, cek skor kecocokan |
| **Perusahaan** | `hrd@nusantara.test` | `password123` | Dashboard metrik HR, pasang lowongan, seleksi pelamar terurut skor, unduh CV pelamar, ubah status |

*Reset data demo Mode Mock:* Hapus key `lk_db_v2` di `localStorage` (Browser DevTools → Application → Local Storage).

---

## UI/UX & Keselarasan Desain Figma

Antarmuka web dirancang dan diselaraskan **1:1 persis dengan desain High-fi di Figma**:
- **Tautan Figma:** [SI Lowongan Kerja UI/UX Design](https://www.figma.com/design/mJMwt3PbMuUrjygS9WEo4e/Untitled)
- **Design Tokens Resmi:**
  - **Warna Utama (Primary):** Biru `#1976D2` (Material Blue)
  - **Warna Aksen (Secondary):** Oranye `#FF9800`
  - **Latar Belakang:** Abu-abu halus `#F5F5F5`
  - **Warna Teks:** `#212121` (teks utama) & `#616161` (teks sekunder)
  - **Border Radius:** Kontrol `8px` (`rounded-lg`), Kartu `16px` (`rounded-2xl`)
  - **Tipografi:** Font `Inter` (Google Fonts)

---

## Pemetaan Halaman ke Kartu Trello (DK)

| Modul / Kartu Trello | Halaman / Komponen | Deskripsi Fitur |
|---|---|---|
| **Beranda Utama** | `pages/Home.jsx` | Hero banner AI, search bar besar, tag pencarian populer, 4 kartu kategori pekerjaan berikon, lowongan pilihan, dan banner CTA dinamis sesuai role. |
| **Registrasi & Login (2 Role)** | `pages/Login.jsx`, `pages/Register.jsx` | Split layout branding biru + form autentikasi untuk Pencari Kerja & Perusahaan. |
| **Pencarian, Pagination & Bookmark** | `pages/JobSearch.jsx` | Layout 2-kolom: Sidebar filter (tersimpan, tipe, kategori, urutkan) + input debounce 350ms, pagination, kartu lowongan dengan bookmark & skor kecocokan. |
| **Detail Lowongan & Lamar** | `pages/JobDetail.jsx` | Breadcrumb, info perusahaan, tombol simpan bookmark, highlight keahlian cocok vs kurang, sidebar lamaran, modal konfirmasi, dan rekomendasi lowongan serupa. |
| **Profil Pencari Kerja & Keamanan** | `pages/seeker/SeekerProfile.jsx`, `components/ChangePasswordCard.jsx` | Banner profil avatar, 4 tab: *Informasi Pribadi* (lengkap dengan alamat, pendidikan, keahlian, ringkasan diri + ganti password), *Berkas CV*, *Riwayat Lamaran*, dan *Lowongan Tersimpan*. |
| **Kelola Berkas CV** | `pages/seeker/CvManager.jsx` | Upload PDF/DOCX (maks. 2 MB) drag & drop, ekstraksi keahlian AI, unduh berkas, status CV aktif untuk matching AI, dan hapus berkas. |
| **Pelacakan Status Lamaran** | `pages/seeker/Applications.jsx` | Riwayat lamaran dengan timeline visual status (*Dikirim → Ditinjau → Keputusan*). |
| **Pemindaian Poster (AI OCR)** | `pages/seeker/ScanPoster.jsx` | Upload/kamera poster lowongan, ekstraksi AI dengan penanda keyakinan (<75%), dan kalkulasi kecocokan CV. |
| **Dashboard & Kelola Lowongan HR** | `pages/company/CompanyJobs.jsx` | 4 Stat Cards (*Lowongan Aktif, Total Pelamar, Status Matching AI, Status Verifikasi Perusahaan*), daftar lowongan, edit & hapus. |
| **Form Pasang/Edit Lowongan** | `pages/company/CompanyJobForm.jsx` | Form terstruktur 3 langkah (*Info Posisi, Lokasi & Syarat AI, Status*) + panduan pengisian di samping. |
| **Seleksi, Peringkat & Unduh CV Pelamar** | `pages/company/Applicants.jsx` | Filter status pills (*Semua, Dikirim, Ditinjau, Diterima, Ditolak*), urut skor kecocokan tertinggi, unduh CV pelamar, dan aksi ubah status. |
| **Profil Perusahaan & Keamanan** | `pages/company/CompanyProfile.jsx`, `components/ProfileForm.jsx` | Kelola identitas perusahaan, industri, alamat, website, narasi profil, serta ganti password. |
| **Navigasi, Notifikasi & Footer** | `components/Navbar.jsx`, `components/Footer.jsx` | Menu bersih, lonceng notifikasi realtime dengan badge unread, dropdown profil cepat, dan footer aplikasi. |

---

## Kontrak Endpoint REST API Backend

Semua endpoint berawalan `/api` dan menggunakan format JSON *snake_case* sesuai ERD:

| Fungsi | Method & Path | Body / Respon |
|---|---|---|
| Health Check | `GET /api/health` | Status server, `db_connected`, `ai_enabled`, dan model aktif |
| Register Akun | `POST /api/auth/register` | Seeker: `{role, full_name, phone, email, password}`; Company: + `{company_name, industry, address}` |
| Login Akun | `POST /api/auth/login` | Balas `{ token, user }` |
| Cek Sesi (Me) | `GET /api/auth/me` | `{ id, role, email, full_name, phone, company }` |
| Ganti Password | `PUT /api/auth/password` | `{ current_password, new_password }` |
| Profil User | `GET/PUT /api/profile` | Profil pribadi (`address`, `education`, `skills`, `summary`) / data perusahaan (`website`, `is_verified`, dll.) |
| Berkas CV | `GET/POST /api/cvs`, `GET /api/cvs/:id/download`, `DELETE /api/cvs/:id` | Upload multipart `file` (PDF/DOCX maks. 2 MB), unduh terautentikasi, hapus CV |
| Cari Lowongan | `GET /api/jobs?q&location&job_type&category&sort_by&page&limit` | Daftar lowongan aktif + `match_score` + `bookmarked` (mendukung pagination) |
| Detail Lowongan | `GET /api/jobs/:id` | Detail posisi + `match` (matched & missing skills) + `applied` + `bookmarked` |
| Bookmark Lowongan | `GET /api/bookmarks`, `POST/DELETE /api/bookmarks/:jobId` | Kelola daftar lowongan tersimpan pencari kerja |
| CRUD Lowongan HR | `GET/POST /api/company/jobs`, `GET/PUT/DELETE /api/company/jobs/:id` | Khusus role perusahaan; daftar menyertakan `applicant_count` |
| Lamar Pekerjaan | `POST /api/jobs/:id/apply` | `{ cv_id }` |
| Lamaran Saya | `GET /api/applications/me` | Daftar lamaran seeker beserta status dan skor |
| Pelamar per Lowongan | `GET /api/company/jobs/:id/applicants` | Urut skor kecocokan tertinggi menurun + info unduh CV |
| Ubah Status Pelamar | `PATCH /api/applications/:id/status` | `{ status }`: `Dikirim`, `Ditinjau`, `Diterima`, `Ditolak` |
| Notifikasi | `GET /api/notifications`, `PATCH /api/notifications/read` | Daftar notifikasi & tandai sudah dibaca (`{ id }` opsional) |
| Scan Poster AI | `POST /api/poster/scan` | Upload gambar poster (multipart), balas `{ scan_id, fields, confidence }` |
| Konfirmasi Scan | `POST /api/poster/scans/:id/confirm` | Simpan lowongan dari poster ke daftar user |
| Daftar / Hapus Scan | `GET /api/poster/scans`, `DELETE /api/poster/scans/:id` | Kelola riwayat poster tersimpan |
