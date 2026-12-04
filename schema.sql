CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  teacher TEXT NOT NULL,
  line TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  edited_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_entries_created ON entries(created_at);

CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
ALTER TABLE entries ADD COLUMN author TEXT;
ALTER TABLE entries ADD COLUMN device TEXT;
CREATE TABLE IF NOT EXISTS bans (device TEXT PRIMARY KEY, name TEXT, created_at INTEGER NOT NULL);
ALTER TABLE entries ADD COLUMN status TEXT NOT NULL DEFAULT 'ok';
ALTER TABLE entries ADD COLUMN approved_at INTEGER;
CREATE TABLE IF NOT EXISTS reactions (entry_id TEXT NOT NULL, device TEXT NOT NULL, kind TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (entry_id, device, kind));
CREATE INDEX IF NOT EXISTS idx_reactions_entry ON reactions(entry_id);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  name TEXT,
  device TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at);
