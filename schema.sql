-- Budget v2 — D1 schema
CREATE TABLE IF NOT EXISTS households (id TEXT PRIMARY KEY, name TEXT, rev INTEGER NOT NULL DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, hid TEXT NOT NULL, username TEXT NOT NULL UNIQUE, name TEXT, role TEXT NOT NULL DEFAULT 'member',
  color TEXT, pw TEXT NOT NULL, salt TEXT NOT NULL, created_at INTEGER);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, uid TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites  (hash TEXT PRIMARY KEY, hid TEXT NOT NULL, name TEXT, role TEXT, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens   (hash TEXT PRIMARY KEY, id TEXT NOT NULL, hid TEXT NOT NULL, uid TEXT NOT NULL, name TEXT, scope TEXT, created INTEGER, last_used INTEGER);
CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, n INTEGER, reset INTEGER);
-- every budget object (groups, categories, accounts, assignments, transactions, settings) is a JSON row;
-- `rev` lets each device fetch only what changed since its last sync
CREATE TABLE IF NOT EXISTS items (
  hid TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, del INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL, by TEXT, PRIMARY KEY (hid, kind, id));
CREATE INDEX IF NOT EXISTS items_rev ON items (hid, rev);
CREATE INDEX IF NOT EXISTS sessions_uid ON sessions (uid);
