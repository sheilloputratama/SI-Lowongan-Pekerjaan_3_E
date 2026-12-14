-- Skema Database MySQL untuk SI Lowongan Kerja
-- Diselaraskan dengan erd_7tabel .drawio, fitur AI, bookmark lowongan, dan notifikasi

CREATE DATABASE IF NOT EXISTS si_lowongan_kerja
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE si_lowongan_kerja;

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(36) PRIMARY KEY,
  role ENUM('seeker', 'company') NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  phone VARCHAR(50) NOT NULL DEFAULT '',
  address TEXT NULL,
  education VARCHAR(255) NOT NULL DEFAULT '',
  skills TEXT NULL,
  summary TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS companies (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  industry VARCHAR(150) NOT NULL DEFAULT '',
  address TEXT NULL,
  description TEXT NULL,
  website VARCHAR(255) NOT NULL DEFAULT '',
  is_verified TINYINT(1) NOT NULL DEFAULT 0,
  CONSTRAINT fk_companies_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS jobs (
  id VARCHAR(36) PRIMARY KEY,
  company_id VARCHAR(36) NULL,
  company_name VARCHAR(255) NOT NULL,
  source ENUM('internal', 'external', 'poster') NOT NULL DEFAULT 'internal',
  title VARCHAR(255) NOT NULL,
  description TEXT NULL,
  requirements TEXT NULL,
  location VARCHAR(255) NOT NULL DEFAULT '',
  job_type VARCHAR(100) NOT NULL DEFAULT '',
  category VARCHAR(150) NOT NULL DEFAULT '',
  contact_info VARCHAR(255) NOT NULL DEFAULT '',
  external_url VARCHAR(500) NULL,
  status ENUM('aktif', 'ditutup') NOT NULL DEFAULT 'aktif',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_jobs_company
    FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS cvs (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  file_path VARCHAR(500) NOT NULL DEFAULT '',
  file_type VARCHAR(20) NOT NULL,
  extracted_text LONGTEXT NULL,
  parsed_data JSON NULL,
  uploaded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_cvs_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS applications (
  id VARCHAR(36) PRIMARY KEY,
  job_id VARCHAR(36) NOT NULL,
  user_id VARCHAR(36) NOT NULL,
  cv_id VARCHAR(36) NOT NULL,
  status ENUM('Dikirim', 'Ditinjau', 'Diterima', 'Ditolak') NOT NULL DEFAULT 'Dikirim',
  match_score INT NOT NULL DEFAULT 0,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_application_job_user (job_id, user_id),
  CONSTRAINT fk_applications_job
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  CONSTRAINT fk_applications_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_applications_cv
    FOREIGN KEY (cv_id) REFERENCES cvs(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS match_results (
  id VARCHAR(36) PRIMARY KEY,
  cv_id VARCHAR(36) NOT NULL,
  job_id VARCHAR(36) NOT NULL,
  score INT NOT NULL,
  matched_skills JSON NULL,
  missing_skills JSON NULL,
  reason TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_match_cv_job (cv_id, job_id),
  CONSTRAINT fk_match_cv
    FOREIGN KEY (cv_id) REFERENCES cvs(id) ON DELETE CASCADE,
  CONSTRAINT fk_match_job
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS poster_scans (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  job_id VARCHAR(36) NULL,
  file_path VARCHAR(500) NOT NULL,
  extracted_data JSON NULL,
  status ENUM('pending', 'confirmed') NOT NULL DEFAULT 'pending',
  scanned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_poster_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_poster_job
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS saved_jobs (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  job_id VARCHAR(36) NOT NULL,
  saved_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_saved_job_user (user_id, job_id),
  CONSTRAINT fk_saved_jobs_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_saved_jobs_job
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS notifications (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  link VARCHAR(255) NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notifications_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
