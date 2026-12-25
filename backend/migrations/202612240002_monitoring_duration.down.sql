DROP INDEX IF EXISTS monitoring_events_endpoint_time_idx;
ALTER TABLE monitoring_events DROP COLUMN IF EXISTS duration_ms;
