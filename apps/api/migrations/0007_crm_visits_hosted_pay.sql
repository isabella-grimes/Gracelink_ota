-- 1. Bookings the customer pays through the supplier (LiteAPI's Payment SDK) instead of GraceLink's own Stripe.
ALTER TABLE bookings ADD COLUMN pay_mode TEXT NOT NULL DEFAULT 'own';   -- own | supplier
ALTER TABLE bookings ADD COLUMN pay_session TEXT;                       -- JSON { prebook_id, transaction_id }: server only
ALTER TABLE bookings ADD COLUMN commission_minor INTEGER;               -- what the supplier pays GraceLink, when it says so
INSERT OR IGNORE INTO accounts(code,name,type,system,created_at) VALUES
  ('1400','Commission receivable (LiteAPI)','asset',1,0),
  ('4200','Commission income','income',1,0);

-- 2. Visitor log: IP address and approximate location. Personal data: erased after settings.visitorLogDays.
CREATE TABLE IF NOT EXISTS visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('page','search','click','checkout','request')),
  ip TEXT,
  country TEXT,                        -- ISO 3166-1 alpha-2
  region TEXT,
  city TEXT,
  path TEXT,                           -- page path, without its query
  detail TEXT,                         -- route searched, partner, booking or request reference
  referrer TEXT,                       -- host only
  device TEXT,                         -- e.g. "Phone · Chrome · Android"
  locale TEXT
);
CREATE INDEX IF NOT EXISTS idx_visits_created ON visits(created_at);
CREATE INDEX IF NOT EXISTS idx_visits_ip ON visits(ip, created_at);
CREATE INDEX IF NOT EXISTS idx_visits_detail ON visits(detail) WHERE kind IN ('checkout','request');
ALTER TABLE clicks ADD COLUMN ip TEXT;
ALTER TABLE clicks ADD COLUMN region TEXT;
ALTER TABLE clicks ADD COLUMN city TEXT;

-- 3. CRM
CREATE TABLE IF NOT EXISTS crm_contacts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  email_key TEXT UNIQUE,               -- lower case
  phone TEXT,
  phone_key TEXT,                      -- digits only
  country TEXT,
  city TEXT,
  language TEXT,
  source TEXT NOT NULL,                -- booking | request | manual
  tags TEXT NOT NULL DEFAULT '[]',     -- JSON array
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  marketing_consent INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crm_contacts_phone ON crm_contacts(phone_key);
CREATE INDEX IF NOT EXISTS idx_crm_contacts_active ON crm_contacts(last_activity_at);

CREATE TABLE IF NOT EXISTS crm_deals (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES crm_contacts(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('new','contacted','quoted','won','lost')),
  value_minor INTEGER,
  currency TEXT,
  source TEXT NOT NULL,                -- booking | request | manual
  source_id TEXT,                      -- bookings.id or visa_requests.id
  source_status TEXT,                  -- last status seen there
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_crm_deals_source ON crm_deals(source, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_crm_deals_contact ON crm_deals(contact_id);
CREATE INDEX IF NOT EXISTS idx_crm_deals_stage ON crm_deals(stage, updated_at);

CREATE TABLE IF NOT EXISTS crm_activities (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES crm_contacts(id) ON DELETE CASCADE,
  deal_id TEXT REFERENCES crm_deals(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('note','call','email','whatsapp','meeting','task','system')),
  text TEXT NOT NULL,
  due_on TEXT,                         -- YYYY-MM-DD, tasks only
  done_at INTEGER,
  created_by TEXT NOT NULL,            -- staff email, or system
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crm_activities_contact ON crm_activities(contact_id, created_at);
CREATE INDEX IF NOT EXISTS idx_crm_activities_tasks ON crm_activities(due_on) WHERE kind='task' AND done_at IS NULL;

-- People erased on request: records from before `at` never bring them back. Only a salted hash is kept.
CREATE TABLE IF NOT EXISTS crm_erased (
  key_hash TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bookings_updated ON bookings(updated_at);

-- 4. LiteAPI allows far more than the 60 searches a minute it was first set to (sandbox: 5 a second)
UPDATE connectors SET definition=json_set(definition, '$.rateLimit.requests', 300)
  WHERE builtin IN ('liteapi_flights','liteapi_hotels') AND json_extract(definition, '$.rateLimit.requests')=60 AND json_extract(definition, '$.rateLimit.perSeconds')=60;
