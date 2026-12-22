CREATE TABLE bale_payment_checkouts (
    payment_id VARCHAR(80) PRIMARY KEY REFERENCES payment_transactions(id) ON DELETE CASCADE,
    charge_id TEXT NOT NULL UNIQUE,
    payer_id BIGINT NOT NULL CHECK (payer_id > 0),
    success_received_at TIMESTAMPTZ,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    settled_at TIMESTAMPTZ
);

CREATE INDEX bale_payment_checkouts_pending_settlement
    ON bale_payment_checkouts (next_attempt_at, payment_id)
    WHERE success_received_at IS NOT NULL AND settled_at IS NULL;

ALTER TABLE payment_transactions ALTER COLUMN rrn TYPE TEXT;
