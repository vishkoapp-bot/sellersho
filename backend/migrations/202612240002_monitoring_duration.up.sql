ALTER TABLE monitoring_events ADD COLUMN IF NOT EXISTS duration_ms INTEGER;
CREATE INDEX IF NOT EXISTS monitoring_events_endpoint_time_idx ON monitoring_events(endpoint, created_at DESC) WHERE duration_ms IS NOT NULL;
