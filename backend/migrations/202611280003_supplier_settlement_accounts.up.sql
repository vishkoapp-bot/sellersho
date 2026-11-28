CREATE TABLE supplier_settlement_accounts (
    id UUID PRIMARY KEY,
    supplier_id VARCHAR(50) NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
    details TEXT NOT NULL CHECK (details LIKE 'enc:v1:%'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX supplier_settlement_accounts_supplier_recent
    ON supplier_settlement_accounts(supplier_id, created_at DESC, id DESC);
