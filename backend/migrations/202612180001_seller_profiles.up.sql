-- The existing per-store plan ids and wallet receipts remain readable by
-- older releases. New subscriptions belong to a person, including after
-- deleting their last shop. No automatic charge is scheduled by this step.
ALTER TABLE subscription_plans
    ADD COLUMN IF NOT EXISTS billing_period text NOT NULL DEFAULT 'legacy',
    ADD COLUMN IF NOT EXISTS niche_limit integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS unlimited_products boolean NOT NULL DEFAULT false;

INSERT INTO subscription_plans (id, name, duration_days, duration_label, price,
    product_limit, allowed_custom_domains, max_stores, sort_order,
    billing_period, niche_limit, unlimited_products)
VALUES
    ('base', 'پایه', 1, 'رایگان', 0, 100, 0, 1, 0, 'free', 4, false),
    ('bronze', 'برنز', 30, 'ماهانه', 199000, 200, 1, 1, 10, 'month', 6, false),
    ('silver', 'نقره‌ای', 30, 'ماهانه', 499000, 400, 1, 2, 20, 'month', 10, false),
    ('gold', 'طلایی', 30, 'ماهانه', 975000, 1000, 2, 3, 30, 'month', 15, false),
    ('platinum', 'پلاتینیوم', 365, 'سالانه', 14900000, 1, 10, 10, 40, 'year', 0, true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS seller_profiles (
    owner_user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    plan_id text NOT NULL DEFAULT 'base' REFERENCES subscription_plans(id),
    expires_at timestamptz,
    trial_used boolean NOT NULL DEFAULT false,
    trial_active boolean NOT NULL DEFAULT false,
    billing_revision bigint NOT NULL DEFAULT 0,
    niche_ids text[] NOT NULL DEFAULT '{}',
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (NOT trial_active OR (trial_used AND expires_at IS NOT NULL))
);

-- Preserve the highest legacy grant and all previously chosen niches.
-- Legacy VIP remains valid without a deadline. Old trial shops move to
-- perpetual free access. Niche order is stable across reruns and shops.
WITH owned AS (
    SELECT s.owner_user_id AS owner, s.id, s.active_plan_id, s.plan_expires_at, s.created_at,
           CASE WHEN jsonb_typeof(s.panel_config->'selectedNicheIds')='array'
                THEN s.panel_config->'selectedNicheIds' ELSE '[]'::jsonb END AS niche_ids
    FROM stores s WHERE s.owner_type='dropshipper' AND s.owner_user_id IS NOT NULL
), grouped AS (
    SELECT owner, bool_or(active_plan_id <> 'trial') AS had_paid_plan
    FROM owned GROUP BY owner
), entitled AS (
    -- An older shop's longer, lower tier must not extend a higher tier.
    SELECT DISTINCT ON (owner) owner, active_plan_id AS plan_id, plan_expires_at
    FROM owned
    WHERE active_plan_id IN ('standard','pro','vip')
      AND (plan_expires_at IS NULL OR plan_expires_at > now())
    ORDER BY owner, CASE active_plan_id WHEN 'vip' THEN 3 WHEN 'pro' THEN 2 ELSE 1 END DESC,
             plan_expires_at DESC NULLS FIRST, id
), first_choices AS (
    SELECT DISTINCT ON (owner, choice) owner, choice, created_at, id, ord
    FROM owned CROSS JOIN LATERAL jsonb_array_elements_text(niche_ids) WITH ORDINALITY AS n(choice,ord)
    WHERE choice IS NOT NULL AND choice <> ''
    ORDER BY owner, choice, created_at, id, ord
)
INSERT INTO seller_profiles (owner_user_id,plan_id,expires_at,trial_used,niche_ids)
SELECT owner, COALESCE(e.plan_id,'base'), e.plan_expires_at,
    had_paid_plan OR EXISTS (
        SELECT 1 FROM owned s JOIN seller_service_purchases p ON p.store_id=s.id
        WHERE s.owner=g.owner AND p.service_type IN ('standard','pro','vip')
    ),
    ARRAY(SELECT choice FROM first_choices c WHERE c.owner=g.owner ORDER BY created_at,id,ord)
FROM grouped g LEFT JOIN entitled e USING (owner)
ON CONFLICT (owner_user_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS store_trust (
    store_id varchar(50) PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
    platform_verified boolean NOT NULL DEFAULT false,
    enamad_id text NOT NULL DEFAULT '',
    enamad_code text NOT NULL DEFAULT '',
    enamad_domain text NOT NULL DEFAULT '',
    enamad_status text NOT NULL DEFAULT 'none' CHECK (enamad_status IN ('none','pending','approved','rejected')),
    reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
    revision bigint NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
);
