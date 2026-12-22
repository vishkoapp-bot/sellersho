ALTER TABLE partner_campaign_attributions
    DROP COLUMN IF EXISTS first_store_link_shared_at,
    DROP COLUMN IF EXISTS first_store_buyable_at;
