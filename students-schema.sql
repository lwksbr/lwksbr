/* Student database (Cloudflare D1, binding STUDENT_DB). Separate from the healing database. */
/* Safe to run more than once. Dates are YYYY-MM-DD; times are UTC. See STUDENT_DATABASE_SETUP.md. */

CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  sort_order INTEGER NOT NULL DEFAULT 100
);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  phone2 TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  date_of_birth TEXT NOT NULL DEFAULT '',
  profession TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  dnd INTEGER NOT NULL DEFAULT 0 CHECK (dnd IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

/* One row per batch. start_date is empty only when the date is not known. */
CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL REFERENCES courses(id),
  start_date TEXT NOT NULL DEFAULT '',
  end_date TEXT NOT NULL DEFAULT '',
  crm_date TEXT NOT NULL DEFAULT '',
  trainer TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

/* One row per student per class. class_id is NULL for old records that only say "Done". */
CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  course_id INTEGER NOT NULL REFERENCES courses(id),
  class_id INTEGER REFERENCES classes(id),
  type TEXT NOT NULL DEFAULT 'fresher' CHECK (type IN ('fresher', 'reviewer')),
  certificate_no TEXT NOT NULL DEFAULT '',
  crm_updated INTEGER NOT NULL DEFAULT 0 CHECK (crm_updated IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

/* Class accounts. Fees offered for new students of a class, and the note under its account sheet. */
CREATE TABLE IF NOT EXISTS class_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL UNIQUE REFERENCES classes(id) ON DELETE CASCADE,
  fresher_fee INTEGER NOT NULL DEFAULT 0 CHECK (fresher_fee >= 0),
  reviewer_fee INTEGER NOT NULL DEFAULT 0 CHECK (reviewer_fee >= 0),
  footnote TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

/* What one student has to pay for one class, in whole rupees. */
CREATE TABLE IF NOT EXISTS student_fees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attendance_id INTEGER NOT NULL UNIQUE REFERENCES attendance(id) ON DELETE CASCADE,
  fee INTEGER NOT NULL CHECK (fee >= 0),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

/* One row per installment. A minus amount is money given back to the student. */
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attendance_id INTEGER NOT NULL REFERENCES attendance(id),
  paid_on TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  mode TEXT NOT NULL CHECK (mode IN ('UPI', 'Cash', 'LWKS', 'Cash*')),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_attendance ON payments(attendance_id);

/* Combined accounts: classes whose students pay together. The classes themselves stay separate. */
CREATE TABLE IF NOT EXISTS joint_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  footnote TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

/* Which classes are in a combined account. A class can be in one only. */
CREATE TABLE IF NOT EXISTS joint_classes (
  class_id INTEGER PRIMARY KEY REFERENCES classes(id) ON DELETE CASCADE,
  joint_id INTEGER NOT NULL REFERENCES joint_accounts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_joint_classes_joint ON joint_classes(joint_id);

/* Discount of one student in a combined account, taken off the fees of all its classes together. */
CREATE TABLE IF NOT EXISTS joint_discounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  joint_id INTEGER NOT NULL REFERENCES joint_accounts(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id),
  discount INTEGER NOT NULL CHECK (discount >= 0),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  UNIQUE (joint_id, student_id)
);

/* Who changed what. Rows are only ever added. */
CREATE TABLE IF NOT EXISTS change_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  changed_at TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  action TEXT NOT NULL,
  record_type TEXT NOT NULL,
  record_id INTEGER NOT NULL,
  student_id INTEGER,
  class_id INTEGER,
  details TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_students_phone ON students(phone);
CREATE INDEX IF NOT EXISTS idx_attendance_student ON attendance(student_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_once ON attendance(class_id, student_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_undated_once ON attendance(student_id, course_id) WHERE class_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_change_log_student ON change_log(student_id);
CREATE INDEX IF NOT EXISTS idx_change_log_class ON change_log(class_id);

INSERT OR IGNORE INTO courses (name, sort_order) VALUES
  ('Basic Pranic Healing', 1),
  ('Advanced Pranic Healing', 2),
  ('Pranic Psychotherapy', 3),
  ('Achieving Oneness with the Higher Soul', 4),
  ('Arhatic Yoga', 5),
  ('Om Mani Padme Hum', 6),
  ('Crystal Healing', 7),
  ('Psychic Self Defence', 8),
  ('Feng Shui', 9),
  ('Hinduism Revealed', 10),
  ('Spiritual Business Management', 11),
  ('Spiritual Essence of Man', 12);
