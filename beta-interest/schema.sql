CREATE TABLE interest (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  ritual TEXT NOT NULL,
  detail TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','waitlisted','approved','declined','invited')),
  reviewed_at TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  notified INTEGER NOT NULL DEFAULT 0,
  acknowledged INTEGER NOT NULL DEFAULT 0,
  notified_id TEXT,
  acknowledged_id TEXT,
  last_attempt TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX requested ON interest(requested_at);
CREATE INDEX review_queue ON interest(review_status, requested_at);

-- Independent of deletions and retries. No address or application ID.
CREATE TABLE mail_attempt (at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
