const { query, execute } = require('./index');

async function addColumnIfMissing(table, column, definition) {
  const rows = await query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (!rows.length) {
    await execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Memastikan kolom tambahan ERD dan tabel fitur baru (saved_jobs, notifications)
 * tersedia pada database yang sudah dibuat sebelumnya.
 */
async function ensureSchema() {
  await addColumnIfMissing('users', 'address', 'TEXT NULL');
  await addColumnIfMissing('users', 'education', "VARCHAR(255) NOT NULL DEFAULT ''");
  await addColumnIfMissing('users', 'skills', 'TEXT NULL');
  await addColumnIfMissing('users', 'summary', 'TEXT NULL');
  await addColumnIfMissing('companies', 'is_verified', 'TINYINT(1) NOT NULL DEFAULT 0');

  await execute(`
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
    ) ENGINE=InnoDB
  `);

  await execute(`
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
    ) ENGINE=InnoDB
  `);

  // Tandai perusahaan demo co1 sebagai terverifikasi jika ada
  await execute("UPDATE companies SET is_verified = 1 WHERE id = 'co1' AND is_verified = 0");
}

if (require.main === module) {
  ensureSchema()
    .then(() => {
      console.log('Migrasi skema MySQL selesai.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Gagal migrasi skema MySQL:', err.message);
      process.exit(1);
    });
}

module.exports = { ensureSchema };
