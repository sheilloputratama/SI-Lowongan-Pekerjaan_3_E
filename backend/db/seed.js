const bcrypt = require('bcryptjs');
const { queryOne, withTransaction } = require('./index');

/**
 * Mengisi data demo awal bila tabel users masih kosong (idempoten).
 */
async function seedIfEmpty() {
  const existing = await queryOne('SELECT COUNT(*) AS cnt FROM users');
  if (existing && existing.cnt > 0) return false;

  const now = Date.now();
  const day = 86400000;
  const ts = (daysAgo) => new Date(now - day * daysAgo);
  const hash = bcrypt.hashSync('password123', 10);

  const users = [
    ['u1', 'company', 'hrd@nusantara.test', hash, 'Rina HRD', '0274-000000', 'Yogyakarta', '', '', ''],
    ['u2', 'seeker', 'pelamar@test.test', hash, 'Pelamar Demo', '08123456789', 'Yogyakarta', 'S1 Teknik Informatika', 'React, JavaScript, SQL, HTML, CSS', 'Pengembang web junior yang berfokus pada antarmuka React dan pengelolaan basis data.'],
    ['u3', 'seeker', 'rina@test.test', hash, 'Rina Pratiwi', '08111111111', 'Sleman', 'S1 Teknologi Informasi', 'React, JavaScript, Tailwind CSS, Git', 'Frontend developer dengan minat pada UI modern.'],
    ['u4', 'seeker', 'budi@test.test', hash, 'Budi Santoso', '08222222222', 'Bantul', 'D3 Manajemen Informatika', 'PHP, MySQL, Laravel', 'Backend developer berpengalaman di PHP dan MySQL.'],
  ];

  const jobs = [
    ['j1', 'co1', 'PT Nusantara Digital Indonesia', 'internal', 'Front-end Developer', 'Membangun antarmuka web modern dengan React dan Tailwind CSS.', 'react, javascript, tailwind css, git', 'Yogyakarta', 'Penuh waktu', 'Teknologi Informasi', 'hrd@nusantara.test', null, 'aktif', ts(2)],
    ['j2', 'co1', 'PT Nusantara Digital Indonesia', 'internal', 'Back-end Developer', 'Mengembangkan REST API dan manajemen basis data.', 'node.js, sql, docker', 'Remote', 'Kontrak', 'Teknologi Informasi', 'hrd@nusantara.test', null, 'aktif', ts(5)],
    ['j3', 'co1', 'PT Nusantara Digital Indonesia', 'internal', 'Magang Quality Assurance', 'Menguji fungsionalitas aplikasi web dan mobile.', 'testing, sql', 'Sleman', 'Magang', 'Teknologi Informasi', 'hrd@nusantara.test', null, 'aktif', ts(8)],
    ['j4', null, 'PT Contoh Eksternal', 'external', 'Customer Service', 'Lowongan dari situs mitra eksternal.', 'komunikasi, microsoft excel', 'Jakarta', 'Penuh waktu', 'Administrasi', '', 'https://example.com/job/customer-service', 'aktif', ts(3)],
    ['j5', null, 'Mitra Karir.com', 'external', 'Frontend Developer (React)', 'Lowongan eksternal Karir.com: Menguasai React, Tailwind CSS, JavaScript ES6, pengalaman 1 tahun.', 'react, tailwind css, javascript es6', 'Jakarta / Hybrid', 'Penuh waktu', 'Teknologi Informasi', '', 'https://example.com/job/frontend-react', 'aktif', ts(1)],
    ['j6', null, 'Mitra TechInAsia', 'external', 'Data Scientist Intern', 'Lowongan eksternal TechInAsia: Mahir Python, dasar Machine Learning, SQL, dan visualisasi data.', 'python, machine learning, sql, visualisasi data', 'Remote', 'Magang', 'Teknologi Informasi', '', 'https://example.com/job/data-scientist-intern', 'aktif', ts(4)],
  ];

  const cvs = [
    [
      'cv1',
      'u2',
      'CV_Pelamar_Demo.pdf',
      '',
      'pdf',
      'react javascript sql html css',
      JSON.stringify({
        nama: 'Pelamar Demo',
        keahlian: ['React', 'JavaScript', 'SQL', 'HTML', 'CSS'],
        pengalaman: ['Junior Web Developer (1 tahun)'],
        pendidikan: ['S1 Teknik Informatika'],
      }),
      ts(3),
    ],
    [
      'cv2',
      'u3',
      'CV_Rina.pdf',
      '',
      'pdf',
      'react javascript tailwind css git',
      JSON.stringify({
        nama: 'Rina Pratiwi',
        keahlian: ['React', 'JavaScript', 'Tailwind CSS', 'Git'],
        pengalaman: ['Frontend Developer Intern (6 bulan)'],
        pendidikan: ['S1 Teknologi Informasi'],
      }),
      ts(3),
    ],
    [
      'cv3',
      'u4',
      'CV_Budi.docx',
      '',
      'docx',
      'php mysql laravel',
      JSON.stringify({
        nama: 'Budi Santoso',
        keahlian: ['PHP', 'MySQL', 'Laravel'],
        pengalaman: ['Backend PHP Developer (1 tahun)'],
        pendidikan: ['D3 Manajemen Informatika'],
      }),
      ts(3),
    ],
  ];

  const applications = [
    ['a1', 'j1', 'u4', 'cv3', 'Dikirim', 0, ts(1)],
    ['a2', 'j1', 'u3', 'cv2', 'Ditinjau', 100, ts(1)],
    ['a3', 'j1', 'u2', 'cv1', 'Dikirim', 50, ts(1)],
  ];

  const notifications = [
    ['n1', 'u1', 'Pelamar Baru Masuk', '3 pelamar telah mendaftar pada lowongan Front-end Developer.', '/company/jobs/j1/applicants', 0, ts(1)],
    ['n2', 'u2', 'Lamaran Terkirim', 'Lamaran Anda untuk Front-end Developer di PT Nusantara Digital Indonesia sedang menunggu peninjauan.', '/applications', 0, ts(1)],
  ];

  await withTransaction(async (conn) => {
    for (const u of users) {
      await conn.execute(
        `INSERT IGNORE INTO users
          (id, role, email, password_hash, full_name, phone, address, education, skills, summary)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        u
      );
    }

    await conn.execute(
      `INSERT IGNORE INTO companies
        (id, user_id, name, industry, address, description, website, is_verified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['co1', 'u1', 'PT Nusantara Digital Indonesia', 'Teknologi Informasi', 'Yogyakarta', 'Perusahaan pengembang perangkat lunak.', 'https://nusantaradigital.example.com', 1]
    );

    for (const j of jobs) {
      await conn.execute(
        `INSERT IGNORE INTO jobs
          (id, company_id, company_name, source, title, description, requirements, location, job_type, category, contact_info, external_url, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        j
      );
    }

    for (const c of cvs) {
      await conn.execute(
        `INSERT IGNORE INTO cvs
          (id, user_id, file_name, file_path, file_type, extracted_text, parsed_data, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        c
      );
    }

    for (const a of applications) {
      await conn.execute(
        `INSERT IGNORE INTO applications
          (id, job_id, user_id, cv_id, status, match_score, applied_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        a
      );
    }

    for (const n of notifications) {
      await conn.execute(
        `INSERT IGNORE INTO notifications
          (id, user_id, title, message, link, is_read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        n
      );
    }
  });

  return true;
}

if (require.main === module) {
  seedIfEmpty()
    .then((seeded) => {
      console.log(seeded ? 'Seed data demo MySQL berhasil dijalankan.' : 'Data sudah ada, proses seed dilewati.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Gagal melakukan seed MySQL:', err.message);
      process.exit(1);
    });
}

module.exports = { seedIfEmpty };
