-- Empty scope is the global fallback. Category rules are keyed by immutable ID.
CREATE TABLE supplier_price_windows (
    scope text PRIMARY KEY,
    days integer NOT NULL CHECK (days BETWEEN 1 AND 3650),
    cap_bps integer NOT NULL CHECK (cap_bps BETWEEN 0 AND 100000),
    updated_by text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Immutable policy snapshots. The existing increase queue owns decisions.
-- Decreases have no queue row. A parent change also impacts inheriting SKUs.
CREATE TABLE supplier_price_events (
    id bigserial PRIMARY KEY,
    supplier_id text NOT NULL,
    product_id text NOT NULL,
    variant_id text NOT NULL DEFAULT '',
    request_id text,
    old_cost bigint NOT NULL CHECK(old_cost>0),
    new_cost bigint NOT NULL CHECK(new_cost>0),
    base_cost bigint NOT NULL CHECK(base_cost>0),
    days integer NOT NULL,
    cap_bps integer NOT NULL,
    inherited boolean NOT NULL DEFAULT false,
    manual boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    applied_at timestamptz
);
CREATE INDEX supplier_price_events_window ON supplier_price_events(product_id,variant_id,applied_at DESC);
CREATE UNIQUE INDEX supplier_price_events_request ON supplier_price_events(request_id,variant_id) WHERE request_id IS NOT NULL;
