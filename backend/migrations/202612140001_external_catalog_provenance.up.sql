-- External catalogue provenance is deliberately separate from the sellable
-- inventory model.  A public listing can document a product, but it must not
-- be treated as a supplier's physical stock or as permission to sell it.
--
-- The import command therefore creates inactive, zero-stock catalogue drafts
-- and records their source identity here.  A normal supplier/origin workflow
-- must set a real cost, stock and fulfilment origin before publication.

CREATE TABLE IF NOT EXISTS product_external_sources (
    product_id VARCHAR(50) PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
    source VARCHAR(32) NOT NULL,
    source_product_id VARCHAR(80) NOT NULL,
    source_url TEXT NOT NULL,
    source_category_id INTEGER,
    source_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    content_hash CHAR(64) NOT NULL,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (source, source_product_id)
);

CREATE INDEX IF NOT EXISTS product_external_sources_source_category_idx
    ON product_external_sources(source, source_category_id);

CREATE TABLE IF NOT EXISTS product_variant_external_sources (
    variant_id UUID PRIMARY KEY REFERENCES product_variants(id) ON DELETE CASCADE,
    source VARCHAR(32) NOT NULL,
    source_variant_id VARCHAR(100) NOT NULL,
    source_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    content_hash CHAR(64) NOT NULL,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (source, source_variant_id)
);

COMMENT ON TABLE product_external_sources IS
    'Public-source provenance. Import alone never assigns a supplier, usable stock or public activation.';
COMMENT ON TABLE product_variant_external_sources IS
    'Public-source provenance for imported selectable product variants.';
