-- Reapplying the migration requires the administrator to review both texts.
ALTER TABLE platform_settings
    DROP COLUMN IF EXISTS supplier_contract_approval_digest,
    DROP COLUMN IF EXISTS seller_contract_approval_digest;
