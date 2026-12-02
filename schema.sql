CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  teacher TEXT NOT NULL,
  line TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  edited_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_entries_created ON entries(created_at);

CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
