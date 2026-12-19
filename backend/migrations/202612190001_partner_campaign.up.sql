-- One clock for the public launch. Replaying a migration or restarting a
-- backend must never renew the campaign or change its registration baseline.
CREATE TABLE IF NOT EXISTS partner_campaign (
    id smallint PRIMARY KEY CHECK (id = 1),
    started_at timestamptz NOT NULL DEFAULT now(),
    duration_days integer NOT NULL DEFAULT 10 CHECK (duration_days BETWEEN 1 AND 365),
    revision bigint NOT NULL DEFAULT 1
);

INSERT INTO partner_campaign (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Bound the landing query by campaign dates without scanning customer accounts.
CREATE INDEX IF NOT EXISTS partner_campaign_registration_idx
    ON user_capabilities (created_at, capability)
    WHERE (capability = 'seller' AND source_type = 'store_ownership')
       OR (capability = 'supplier' AND source_type = 'supplier_registration');
