-- Monitoring events are intentionally value-free: callers store bounded metadata,
-- never credentials, request bodies, payment data, or user messages.
CREATE TABLE IF NOT EXISTS monitoring_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  user_role VARCHAR(40) NOT NULL DEFAULT '',
  category VARCHAR(40) NOT NULL,
  action VARCHAR(100) NOT NULL,
  result VARCHAR(20) NOT NULL DEFAULT 'success',
  description VARCHAR(500) NOT NULL DEFAULT '',
  resource_type VARCHAR(60) NOT NULL DEFAULT '',
  resource_id VARCHAR(100) NOT NULL DEFAULT '',
  request_id VARCHAR(80) NOT NULL DEFAULT '',
  route VARCHAR(300) NOT NULL DEFAULT '',
  page_url VARCHAR(500) NOT NULL DEFAULT '',
  component VARCHAR(160) NOT NULL DEFAULT '',
  endpoint VARCHAR(300) NOT NULL DEFAULT '',
  http_method VARCHAR(10) NOT NULL DEFAULT '',
  http_status SMALLINT NOT NULL DEFAULT 0,
  error_code VARCHAR(100) NOT NULL DEFAULT '',
  fingerprint CHAR(64) NOT NULL DEFAULT '',
  severity VARCHAR(16) NOT NULL DEFAULT 'low',
  diagnostics JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS monitoring_events_user_time_idx ON monitoring_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS monitoring_events_category_time_idx ON monitoring_events(category, created_at DESC);
CREATE INDEX IF NOT EXISTS monitoring_events_fingerprint_time_idx ON monitoring_events(fingerprint, created_at DESC) WHERE fingerprint <> '';
CREATE INDEX IF NOT EXISTS monitoring_events_request_idx ON monitoring_events(request_id) WHERE request_id <> '';

CREATE TABLE IF NOT EXISTS monitoring_sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_ref VARCHAR(100) NOT NULL UNIQUE,
  token_digest CHAR(64) NOT NULL DEFAULT '',
  role VARCHAR(40) NOT NULL DEFAULT '',
  route VARCHAR(300) NOT NULL DEFAULT '',
  device VARCHAR(120) NOT NULL DEFAULT '',
  browser VARCHAR(120) NOT NULL DEFAULT '',
  os VARCHAR(120) NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '30 minutes',
  revoked_at TIMESTAMPTZ,
  revoke_reason VARCHAR(160) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS monitoring_sessions_online_idx ON monitoring_sessions(last_seen_at DESC) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS monitoring_sessions_user_idx ON monitoring_sessions(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS monitoring_sessions_token_idx ON monitoring_sessions(token_digest) WHERE token_digest <> '';

CREATE TABLE IF NOT EXISTS monitoring_incident_state (
  fingerprint CHAR(64) PRIMARY KEY,
  status VARCHAR(24) NOT NULL DEFAULT 'new' CHECK (status IN ('new','investigating','identified','fix_in_progress','resolved','reopened')),
  assigned_to VARCHAR(100) NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS monitoring_admin_audit (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  administrator_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(100) NOT NULL,
  target_id VARCHAR(100) NOT NULL DEFAULT '',
  reason VARCHAR(500) NOT NULL DEFAULT '',
  request_id VARCHAR(80) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS monitoring_admin_audit_time_idx ON monitoring_admin_audit(created_at DESC);
