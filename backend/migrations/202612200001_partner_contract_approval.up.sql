-- Existing text has no verifiable approval. Leave it unpublished until an
-- administrator reviews a new revision. Historical signatures stay untouched.
ALTER TABLE platform_settings
    ADD COLUMN IF NOT EXISTS seller_contract_approval_digest TEXT,
    ADD COLUMN IF NOT EXISTS supplier_contract_approval_digest TEXT;
