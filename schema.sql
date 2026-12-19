CREATE TABLE IF NOT EXISTS healing_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submitted_at TEXT NOT NULL,
  submitted_by TEXT NOT NULL,
  healer_name TEXT NOT NULL,
  healing_date TEXT NOT NULL,
  patient_name TEXT NOT NULL,
  healing_count INTEGER NOT NULL CHECK (healing_count BETWEEN 1 AND 10),
  rate_per_healing INTEGER NOT NULL CHECK (rate_per_healing >= 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_healing_entries_patient
  ON healing_entries(patient_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_healing_entries_healing_date
  ON healing_entries(healing_date);
