-- Commits become visible together with their invalidation, even for direct SQL
-- imports and writes by an older application binary. Each pooled PostgreSQL
-- writer advances its own counter, avoiding a shared row lock on order writes.
CREATE TABLE public_catalog_generations (
    writer integer PRIMARY KEY,
    generation bigint NOT NULL
);

CREATE FUNCTION advance_public_catalog_generation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO public_catalog_generations AS c (writer, generation)
    VALUES (pg_backend_pid(), 1)
    ON CONFLICT (writer) DO UPDATE SET generation = c.generation + 1;
    RETURN NULL;
END
$$;

-- One bump per statement, regardless of the number of variants imported.
DO $$
DECLARE
    source_table text;
BEGIN
    FOREACH source_table IN ARRAY ARRAY[
        'products',
        'product_variants',
        'product_variant_images',
        'product_niches',
        'niches',
        'categories',
        'product_attribute_values',
        'suppliers',
        'stores',
        'store_products',
        'store_variant_visibility',
        'store_variant_defaults',
        'store_niche_overrides',
        'store_product_overrides',
        'store_variant_overrides',
        'store_margin_locks',
        'platform_settings',
        'platform_pct_products',
        'platform_pct_categories',
        'product_margin_ceilings',
        'seller_discount_campaigns',
        'catalog_public_prices',
        'catalog_scope_revisions'
    ] LOOP
        EXECUTE format(
            'CREATE TRIGGER invalidate_public_catalog AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION advance_public_catalog_generation()',
            source_table
        );
    END LOOP;
END
$$;
