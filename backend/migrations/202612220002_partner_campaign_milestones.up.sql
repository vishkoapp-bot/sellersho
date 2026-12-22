ALTER TABLE partner_campaign_attributions
    ADD COLUMN IF NOT EXISTS first_store_buyable_at timestamptz,
    ADD COLUMN IF NOT EXISTS first_store_link_shared_at timestamptz;
