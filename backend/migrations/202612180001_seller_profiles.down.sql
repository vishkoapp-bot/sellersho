-- Disposable database only. Never remove subscriptions or wallet history in production.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM store_trust) OR EXISTS (SELECT 1 FROM seller_profiles) THEN
        RAISE EXCEPTION 'archive seller memberships, niches and trust decisions before reverting';
    END IF;
END $$;
DROP TABLE IF EXISTS store_trust;
DROP TABLE IF EXISTS seller_profiles;
DELETE FROM subscription_plans WHERE billing_period IN ('free','month','year');
ALTER TABLE subscription_plans DROP COLUMN IF EXISTS billing_period,
    DROP COLUMN IF EXISTS niche_limit, DROP COLUMN IF EXISTS unlimited_products;
