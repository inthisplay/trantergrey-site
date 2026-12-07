-- Archived directory entries remain recoverable without appearing in assignment lists.
CREATE TABLE IF NOT EXISTS admin_team_directory_archive (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  nickname TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS team_directory_commands (
  request_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  action TEXT NOT NULL,
  expected_updated_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
