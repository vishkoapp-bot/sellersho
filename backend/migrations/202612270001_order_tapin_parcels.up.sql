-- Preserve exactly what was quoted. Never backfill old orders with guessed rates.
CREATE TABLE order_tapin_parcels (
    order_id varchar(255) NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    position integer NOT NULL CHECK (position >= 0),
    supplier_id text NOT NULL,
    plan jsonb NOT NULL CHECK (jsonb_typeof(plan) = 'object'),
    provider_order_id text,
    tracking_number text,
    PRIMARY KEY (order_id, position)
);
