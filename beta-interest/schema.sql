CREATE TABLE interest (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  ritual TEXT NOT NULL,
  detail TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  notified INTEGER NOT NULL DEFAULT 0,
  acknowledged INTEGER NOT NULL DEFAULT 0,
  notified_id TEXT,
  acknowledged_id TEXT,
  last_attempt TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX requested ON interest(requested_at);

-- Independent of deletions and retries. No address or application ID.
CREATE TABLE mail_attempt (at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
