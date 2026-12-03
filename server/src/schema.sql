-- 実装仕様書 6章
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS phones (
  id INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  mac TEXT NOT NULL UNIQUE, last_ip TEXT, label TEXT,
  last_seen_at TEXT, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  code TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 3),
  weight_g REAL NOT NULL,
  owner_member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  return_by TEXT,
  on_tray INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS carry_windows (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  days TEXT NOT NULL CHECK (length(days) = 7),
  start TEXT NOT NULL, end TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  time TEXT NOT NULL, tolerance_min INTEGER NOT NULL DEFAULT 30);

CREATE TABLE IF NOT EXISTS schedule_results (
  id INTEGER PRIMARY KEY,
  schedule_id INTEGER NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','done','late','missed')),
  taken_at TEXT, alert_id INTEGER,
  UNIQUE (schedule_id, date));

CREATE TABLE IF NOT EXISTS tray_events (
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('take','return','unknown','register','tare')),
  item_ids TEXT NOT NULL DEFAULT '[]',
  delta_g REAL NOT NULL, weight_g REAL NOT NULL, error_g REAL,
  member_id INTEGER);
CREATE INDEX IF NOT EXISTS idx_tray_events_ts ON tray_events(ts);

CREATE TABLE IF NOT EXISTS door_events (
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('r4','mac','dev')),
  open_count INTEGER, battery INTEGER,
  result TEXT CHECK (result IN ('notified','no_target','arrival','outside_window')));
CREATE INDEX IF NOT EXISTS idx_door_events_ts ON door_events(ts);

CREATE TABLE IF NOT EXISTS presence_log (
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('home','away')),
  door_event_id INTEGER REFERENCES door_events(id));

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('exit','schedule','checkout_who','checkout_overdue','door_sensor','tray_offline')),
  member_id INTEGER,
  item_ids TEXT NOT NULL DEFAULT '[]',
  door_event_id INTEGER, ref_id INTEGER,
  message TEXT NOT NULL,
  sound INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','acked','cleared')),
  cleared_at TEXT, cleared_reason TEXT,
  remind_count INTEGER NOT NULL DEFAULT 0, last_remind_at TEXT);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);

CREATE TABLE IF NOT EXISTS checkouts (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id),
  taken_event_id INTEGER REFERENCES tray_events(id),
  member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting','asking_all','unknown','assigned','returned')),
  taken_at TEXT NOT NULL, assigned_at TEXT, returned_at TEXT,
  overdue_alerted INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY,
  member_id INTEGER REFERENCES members(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL, last_ok_at TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_push_member ON push_subscriptions(member_id);
