-- Per-store record that the dropshipper shared their store link at least
-- once (goal-dashboard roadmap step 4). Independent of the partner
-- campaign attribution flag: organic sellers without an attribution row
-- get a durable tick too, and sharing store A never ticks store B.
CREATE TABLE store_link_shares (
    store_id varchar(50) PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
    shared_at timestamptz NOT NULL DEFAULT now()
);

-- No backfill, deliberately: the only historical signal,
-- partner_campaign_attributions.first_store_link_shared_at, is per USER
-- and records no store_id, and store_products carries no timestamp, so
-- the data cannot prove WHICH of a seller's stores was buyable/shared.
-- Ticking every store the user owns would mark a brand-new store's
-- roadmap step 4 done and break store independence. A pre-existing
-- seller ticks the step by sharing that store's link again, which the
-- per-store endpoint records exactly.
