package repository

// Team 04 live parity integration tests. These run ONLY when
// TEAM04_TEST_DATABASE_URL is set to a DISPOSABLE local Postgres (never
// the live database); otherwise they skip. The schema below is a
// minimal subset of the real migrations, sufficient for the catalog
// queries under test.

import (
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"testing"

	"github.com/drup/platform/internal/testdb"

	"github.com/drup/platform/internal/domain"
	_ "github.com/lib/pq"
)

func team04TestDB(t *testing.T) *sql.DB {
	t.Helper()
	dsn := os.Getenv("TEAM04_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEAM04_TEST_DATABASE_URL not set; skipping disposable-DB integration test")
	}
	db, err := testdb.Open(t, dsn)
	if err != nil {
		t.Fatalf("open test DB: %v", err)
	}
	if err := db.Ping(); err != nil {
		t.Fatalf("ping test DB: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func team04Seed(t *testing.T, db *sql.DB) {
	t.Helper()

	// This fixture rebuilds both tables in the shared disposable DB. Preserve
	// the real migrated definitions so later catalog tests still check the
	// migration, and a missing index is never manufactured by the fixture.
	rows, err := db.Query(`SELECT pg_get_indexdef(indexrelid) FROM pg_index
		WHERE (indrelid = to_regclass('products')
		  AND indexrelid IN (to_regclass('idx_products_title_trgm'), to_regclass('idx_products_description_trgm')))
		   OR (indrelid = to_regclass('dk_category_brands')
		  AND indexrelid = to_regclass('dk_category_brands_lookup_idx'))`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var migratedIndexes []string
	for rows.Next() {
		var definition string
		if err := rows.Scan(&definition); err != nil {
			t.Fatal(err)
		}
		migratedIndexes = append(migratedIndexes, definition)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}

	ddl := []string{
		`DROP TABLE IF EXISTS dk_category_attribute_values, dk_category_attributes, dk_attribute_values, dk_attributes, dk_category_brands, dk_category_colors, search_queries, store_products, product_images, product_variant_images, product_variants, product_niches, pending_approvals, products, categories, suppliers CASCADE`,
		`CREATE TABLE categories (id VARCHAR(50) PRIMARY KEY, title TEXT NOT NULL, slug VARCHAR(100) NOT NULL, icon_name TEXT, gradient TEXT, image_url TEXT, parent_id VARCHAR(50), is_active BOOLEAN NOT NULL DEFAULT TRUE,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			created_at timestamp with time zone NOT NULL DEFAULT now(),
			depth smallint NOT NULL DEFAULT 0,
			sort_order integer NOT NULL DEFAULT 0)`,
		// suppliers carries approval_status (migration 202610190003):
		// the gap-12 catalog predicate reads it whenever the table
		// exists. No rows are seeded — the seeded products' supplier
		// has no row, which the predicate deliberately fails open on.
		// TEST-02: name + owner_user_id are part of the migrated shape;
		// without them this DROP+rebuild breaks every later test in the
		// shared disposable DB that inserts a supplier (59 failures).
		`CREATE TABLE suppliers (id VARCHAR(50) PRIMARY KEY, name VARCHAR(200) NOT NULL DEFAULT '', owner_user_id UUID, approval_status VARCHAR(20) NOT NULL DEFAULT 'approved',
			-- TEST-02: shape-compatible columns (shared-DB pollution repair)
			warehouse_city VARCHAR(255) NOT NULL DEFAULT 'تهران',
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			approved_at timestamp with time zone,
			approved_by character varying(50),
			badge character varying(50),
			created_at timestamp with time zone NOT NULL DEFAULT now(),
			default_markup_type character varying(10),
			default_markup_value numeric(10,2),
			delivery_score integer DEFAULT 100,
			description text,
			logo_url text,
			rating numeric(3,2) DEFAULT 5.00,
			rejection_reason text,
			signed_contract_version integer NOT NULL DEFAULT 1,
			supports_direct_shipping boolean DEFAULT false,
			suspended_at timestamp with time zone,
			suspended_by text,
			suspension_reason text,
			tapin_shop_id text,
			tapin_token text,
			total_products integer DEFAULT 0,
			warehouse_city_confirmed boolean NOT NULL DEFAULT false,
			warehouse_city_source character varying(20))`,
		`CREATE TABLE products (id VARCHAR(50) PRIMARY KEY, title VARCHAR(255) NOT NULL, slug VARCHAR(255) UNIQUE NOT NULL, category_slug VARCHAR(100), supplier_id VARCHAR(50), original_price BIGINT NOT NULL, supplier_base_cost BIGINT NOT NULL, platform_margin BIGINT NOT NULL DEFAULT 0, is_original BOOLEAN NOT NULL DEFAULT TRUE, stock INT NOT NULL DEFAULT 0, image_url TEXT, specs JSONB DEFAULT '{}'::jsonb, description TEXT, warehouse_name VARCHAR(100) DEFAULT 'انبار مرکزی تهران'::character varying , preparation_days INT DEFAULT 1, supplier_warranty VARCHAR(100), is_featured BOOLEAN DEFAULT FALSE, is_special_deal BOOLEAN DEFAULT FALSE, fulfillment_method VARCHAR(50) DEFAULT 'warehouse'::character varying , supply_option VARCHAR(50) DEFAULT '1day'::character varying , is_active BOOLEAN NOT NULL DEFAULT TRUE, brand TEXT NOT NULL DEFAULT '', spn_number BIGINT, length_mm INT, width_mm INT, height_mm INT, weight_grams INT, shipping_class TEXT NOT NULL DEFAULT 'standard', tax_class TEXT NOT NULL DEFAULT 'standard', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			-- TEST-02: shape-compatible columns (shared-DB pollution repair)
			measurement_status VARCHAR(255) NOT NULL DEFAULT 'unverified',
			-- TEST-02: shape-compatible columns (shared-DB pollution repair)
			measurement_version INTEGER NOT NULL DEFAULT 0,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			attribute_schema jsonb,
			barcode character varying(64),
			base_price_override bigint,
			implicit_agreement boolean NOT NULL DEFAULT false,
			implicit_agreement_until timestamp with time zone,
			markup_type character varying(10),
			markup_value numeric(10,2),
			measurement_revision_id text,
			measurement_source character varying(20),
			origin_supplier_warehouse_id text,
			packaging_height_mm integer,
			packaging_length_mm integer,
			packaging_width_mm integer,
			product_type text NOT NULL DEFAULT 'legacy'::text,
			rating numeric(3,2) NOT NULL DEFAULT 0,
			reviews_count integer NOT NULL DEFAULT 0,
			schema_version integer NOT NULL DEFAULT 0,
			spn character varying(20),
			updated_at timestamp with time zone NOT NULL DEFAULT now(),
			warranty_property_id character varying(60))`,
		`CREATE TABLE product_niches (product_id VARCHAR(50) NOT NULL, niche_id VARCHAR(50) NOT NULL, PRIMARY KEY (product_id, niche_id))`,
		`CREATE TABLE product_variants (id UUID  DEFAULT gen_random_uuid() PRIMARY KEY, product_id VARCHAR(50) NOT NULL, spnc VARCHAR(12) NOT NULL UNIQUE, spnc_number INT, variant_name TEXT NOT NULL DEFAULT 'x', attributes JSONB NOT NULL DEFAULT '{}', is_default BOOLEAN NOT NULL DEFAULT FALSE, stock INT NOT NULL DEFAULT 0, supplier_base_cost BIGINT, weight_grams INT, length_mm INT, width_mm INT, height_mm INT, sale_price BIGINT, sale_from TIMESTAMPTZ, sale_to TIMESTAMPTZ, shipping_class TEXT, tax_class TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			combination_key text,
			inventory_mode text NOT NULL DEFAULT 'legacy'::text,
			is_active boolean NOT NULL DEFAULT true,
			max_cart_qty integer,
			measurement_revision_id text,
			measurement_source text,
			measurement_status text NOT NULL DEFAULT 'unverified'::text,
			measurement_version integer NOT NULL DEFAULT 0,
			min_cart_qty integer NOT NULL DEFAULT 1,
			selection jsonb NOT NULL DEFAULT '{}'::jsonb)`,
		`CREATE TABLE product_images (id UUID  DEFAULT gen_random_uuid() PRIMARY KEY, product_id VARCHAR(50) NOT NULL, image_url TEXT NOT NULL, sort_order INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
		`CREATE TABLE product_variant_images (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), variant_id UUID NOT NULL, image_url TEXT NOT NULL, sort_order INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
		`CREATE TABLE store_products (store_id VARCHAR(50) NOT NULL, product_id VARCHAR(50) NOT NULL, position INT NOT NULL DEFAULT 0, PRIMARY KEY (store_id, product_id))`,
		// search_queries includes the migrated catalog_result_count column.
		`CREATE TABLE search_queries (id BIGSERIAL PRIMARY KEY, term_normalized TEXT NOT NULL, store_slug TEXT NOT NULL, result_count INTEGER NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			catalog_result_count integer)`,
		`CREATE TABLE pending_approvals (id VARCHAR(50) PRIMARY KEY, entity_type VARCHAR(50) NOT NULL, target_id VARCHAR(50) NOT NULL, title TEXT NOT NULL, requested_data JSONB NOT NULL DEFAULT '{}', requested_by VARCHAR(50) NOT NULL, status VARCHAR(50)  DEFAULT 'pending'::character varying NOT NULL, rejection_reason TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), reviewed_at TIMESTAMPTZ)`,
		`CREATE TABLE dk_attributes (dk_attr_id INT PRIMARY KEY, title TEXT NOT NULL, type VARCHAR(50) NOT NULL DEFAULT 'checkbox')`,
		`CREATE TABLE dk_attribute_values (dk_attr_id INT NOT NULL, dk_value_id INT NOT NULL, title_fa TEXT NOT NULL, title_en TEXT, PRIMARY KEY (dk_attr_id, dk_value_id))`,
		`CREATE TABLE dk_category_attributes (category_id VARCHAR(50) NOT NULL, dk_attr_id INT NOT NULL, PRIMARY KEY (category_id, dk_attr_id))`,
		`CREATE TABLE dk_category_attribute_values (category_id VARCHAR(50) NOT NULL, dk_attr_id INT NOT NULL, dk_value_id INT NOT NULL, PRIMARY KEY (category_id, dk_attr_id, dk_value_id))`,
		`CREATE TABLE dk_category_brands (category_id VARCHAR(50) NOT NULL, dk_brand_id INT NOT NULL, code VARCHAR(100), title_fa TEXT NOT NULL, title_en TEXT, PRIMARY KEY (category_id, dk_brand_id))`,
		`CREATE TABLE dk_category_colors (category_id VARCHAR(50) NOT NULL, dk_color_id INT NOT NULL, title TEXT NOT NULL, hex_code VARCHAR(20), PRIMARY KEY (category_id, dk_color_id))`,
		// TEST-02 round 5: re-seed the migration-canonical suppliers
		// (sup-ali from 000011_direct_dropship; sup-khanoumi /
		// sup-technolife / sup-filimo from 000002_seed_data). This
		// fixture DROP TABLEs suppliers, deleting those rows for every
		// later test in the shared disposable DB; tests that lock those
		// accounts (storage assessment, finance writers) then fail at
		// the row guard ("no rows in result set"). ON CONFLICT DO
		// NOTHING keeps it safe if a row already exists. The fixture's
		// own suppliers use different ids, so its own tests are
		// unaffected.
		`INSERT INTO suppliers (id, name) VALUES ('sup-ali',''),('sup-filimo',''),('sup-khanoumi',''),('sup-technolife','') ON CONFLICT (id) DO NOTHING`,
	}
	for _, q := range append(ddl, migratedIndexes...) {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("DDL failed (%q): %v", q, err)
		}
	}
	seed := []string{
		`INSERT INTO categories VALUES ('cat-gold','طلا و زیورآلات','gold','Coins','g','u',NULL,FALSE)`,
		`INSERT INTO categories VALUES ('cat-digital','کالای دیجیتال','digital','Smartphone','g','u',NULL,TRUE)`,
		`INSERT INTO categories VALUES ('cat-dk-1','گوشی موبایل','mobile-phone','Smartphone','g','u','cat-digital',TRUE)`,
		`INSERT INTO products (id,title,slug,category_slug,supplier_id,original_price,supplier_base_cost,platform_margin,is_original,stock,image_url,specs,description,warehouse_name,preparation_days,supplier_warranty,is_featured,is_special_deal,fulfillment_method,supply_option,is_active,brand,spn_number,length_mm,width_mm,height_mm,weight_grams) VALUES ('prod-active-1','دستبند طلا','gold-bracelet','gold-silver','sup-1',72500000,58000000,0,TRUE,5,'img','{"power":"1450 وات"}','desc','انبار مرکزی تهران',1,'۱۸ ماه گارانتی شرکتی',FALSE,FALSE,'warehouse','1day',TRUE,'نشر دمو',10000002,120,80,40,500)`,
		`INSERT INTO products (id,title,slug,category_slug,supplier_id,original_price,supplier_base_cost,platform_margin,is_original,stock,image_url,description,warehouse_name,preparation_days,supplier_warranty,is_featured,is_special_deal,fulfillment_method,supply_option,is_active,brand,spn_number) VALUES ('prod-active-2','کتاب نشر','book-nashr','books','sup-1',500000,400000,0,TRUE,10,'img','desc','انبار مرکزی تهران',1,'گارانتی',FALSE,FALSE,'warehouse','1day',TRUE,'نشر',10000003)`,
		`INSERT INTO products (id,title,slug,category_slug,supplier_id,original_price,supplier_base_cost,platform_margin,is_original,stock,image_url,description,warehouse_name,preparation_days,supplier_warranty,is_featured,is_special_deal,fulfillment_method,supply_option,is_active,brand,spn_number) VALUES ('prod-inactive-1','گوشی تست','test-phone','mobile','sup-1',1000000,800000,0,TRUE,0,'img','desc','انبار مرکزی تهران',1,'گارانتی',FALSE,FALSE,'warehouse','1day',FALSE,'نشر دمو',10000004)`,
		`INSERT INTO product_variants (id,product_id,spnc,spnc_number,variant_name,attributes,is_default,stock,supplier_base_cost,created_at) VALUES ('11111111-1111-1111-1111-111111111111','prod-active-1','FE16A2E1',20000001,'پیش‌فرض','{}',TRUE,5,NULL,NOW())`,
		`INSERT INTO product_variants (id,product_id,spnc,spnc_number,variant_name,attributes,is_default,stock,supplier_base_cost,created_at) VALUES ('22222222-2222-2222-2222-222222222222','prod-active-1','55F08797',20000002,'نگین‌دار','{"style":"نگین‌دار"}',FALSE,2,64000000,NOW())`,
		`INSERT INTO product_images VALUES ('33333333-3333-3333-3333-333333333333','prod-active-1','img2',1,NOW())`,
		`INSERT INTO product_images VALUES ('44444444-4444-4444-4444-444444444444','prod-active-1','img1',0,NOW())`,
		`INSERT INTO store_products VALUES ('store-a','prod-active-1',0)`,
		`INSERT INTO store_products VALUES ('store-b','prod-active-1',1)`,
		`INSERT INTO dk_attributes VALUES (2226,'سیستم عامل','checkbox')`,
		`INSERT INTO dk_attribute_values VALUES (2226,19239,'Android','Android')`,
		`INSERT INTO dk_category_attributes VALUES ('cat-dk-1',2226)`,
		`INSERT INTO dk_category_attribute_values VALUES ('cat-dk-1',2226,19239)`,
		`INSERT INTO dk_category_brands VALUES ('cat-dk-1',7,'samsung','سامسونگ','Samsung')`,
		`INSERT INTO dk_category_colors VALUES ('cat-dk-1',1,'مشکی','#000000')`,
	}
	for _, q := range seed {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("seed failed (%q): %v", q[:60], err)
		}
	}
	// TEST-02 round 4: the CASCADE drop above also dropped the inventory_effective_measurements view; re-create it.
	createEffectiveMeasurementsView(t, db)
}

func TestTeam04CatalogRepo(t *testing.T) {
	db := team04TestDB(t)
	team04Seed(t, db)
	repo := NewCatalogRepository(db)
	ctx := context.Background()

	// D42: list returns active only (2 of 3 seeded products).
	products, err := repo.GetProducts(ctx, ProductFilter{})
	if err != nil {
		t.Fatalf("GetProducts: %v", err)
	}
	if len(products) != 2 {
		t.Fatalf("GetProducts returned %d products, want 2 active only", len(products))
	}
	// D41: brand EXACT match.
	byExact, err := repo.GetProducts(ctx, ProductFilter{Brand: "نشر دمو"})
	if err != nil || len(byExact) != 1 || byExact[0].ID != "prod-active-1" {
		t.Fatalf("brand exact 'نشر دمو' = %v (err %v), want only prod-active-1", idsOf(byExact), err)
	}
	byPartial, err := repo.GetProducts(ctx, ProductFilter{Brand: "نشر"})
	if err != nil || len(byPartial) != 1 || byPartial[0].ID != "prod-active-2" {
		t.Fatalf("brand exact 'نشر' = %v (err %v), want only prod-active-2 (no partial match)", idsOf(byPartial), err)
	}
	// A shared slug prefix alone is not a category relationship.
	byCat, err := repo.GetProducts(ctx, ProductFilter{CategorySlug: "gold"})
	if err != nil || len(byCat) != 0 {
		t.Fatalf("category 'gold' = %d, want 0 (unrelated slug)", len(byCat))
	}
	// D42: detail of an inactive product still resolves (live 200).
	inactive, err := repo.GetProductByID(ctx, "prod-inactive-1")
	if err != nil || inactive == nil || inactive.IsActive {
		t.Fatalf("GetProductByID(inactive) = %+v (err %v), want the product with IsActive=false", inactive, err)
	}
	// D46: spn lookup resolves; specs/dims scan through.
	bySpn, err := repo.GetProductBySpn(ctx, 10000002)
	if err != nil || bySpn == nil || bySpn.ID != "prod-active-1" {
		t.Fatalf("GetProductBySpn(10000002) = %+v (err %v)", bySpn, err)
	}
	if bySpn.Specs["power"] != "1450 وات" {
		t.Fatalf("specs not scanned: %v", bySpn.Specs)
	}
	if bySpn.LengthMM == nil || *bySpn.LengthMM != 120 {
		t.Fatalf("lengthMm not scanned: %v", bySpn.LengthMM)
	}
	if _, err := repo.GetProductBySpn(ctx, 99999999); err != nil {
		t.Fatalf("GetProductBySpn unknown: %v", err)
	}
	// D28: variants in repo order, defaults first; gallery in sort_order.
	variants, err := repo.GetProductVariants(ctx, "prod-active-1")
	if err != nil || len(variants) != 2 || !variants[0].IsDefault || variants[0].Spnc != "FE16A2E1" {
		t.Fatalf("variants = %+v (err %v), want default first", variants, err)
	}
	if variants[1].SupplierBaseCost == nil || *variants[1].SupplierBaseCost != 64000000 {
		t.Fatalf("variant cost not scanned: %+v", variants[1])
	}
	images, err := repo.GetProductImages(ctx, "prod-active-1")
	if err != nil || len(images) != 2 || images[0] != "img1" || images[1] != "img2" {
		t.Fatalf("images = %v (err %v), want [img1 img2] in sort_order", images, err)
	}
	// D21 storeCount: two distinct stores carry prod-active-1.
	n, err := repo.GetProductStoreCount(ctx, "prod-active-1")
	if err != nil || n != 2 {
		t.Fatalf("storeCount = %d (err %v), want 2", n, err)
	}
	// D39: categories carry parentId and include the inactive cat-gold.
	cats, err := repo.GetCategories(ctx)
	if err != nil || len(cats) != 3 {
		t.Fatalf("GetCategories = %d (err %v), want 3 incl. inactive", len(cats), err)
	}
	for _, c := range cats {
		if c.ID == "cat-dk-1" && (c.ParentID == nil || *c.ParentID != "cat-digital") {
			t.Fatalf("cat-dk-1 parentId = %v, want cat-digital", c.ParentID)
		}
		if c.ID == "cat-gold" && c.ParentID != nil {
			t.Fatalf("cat-gold parentId = %v, want nil", c.ParentID)
		}
	}
	// Category JSON includes the active-product count for its subtree.
	b, _ := json.Marshal(cats[0])
	var m map[string]json.RawMessage
	_ = json.Unmarshal(b, &m)
	if len(m) != 8 {
		t.Fatalf("category JSON keys = %v, want exactly 8", m)
	}
	for _, k := range []string{"id", "title", "slug", "iconName", "gradient", "imageUrl", "parentId", "productCount"} {
		if _, ok := m[k]; !ok {
			t.Fatalf("category JSON missing key %q", k)
		}
	}
	var categoryCount int
	if err := json.Unmarshal(m["productCount"], &categoryCount); err != nil || categoryCount != 0 {
		t.Fatalf("category count=%d error=%v, want zero for empty subtree", categoryCount, err)
	}
	if _, err := db.Exec(`INSERT INTO categories(id,title,slug,parent_id) VALUES
		('cat-metal','Metal','metal','cat-gold'),('cat-bracelet','Bracelet','gold-silver','cat-metal')`); err != nil {
		t.Fatal(err)
	}
	counts, err := repo.GetCategoryProductCounts(ctx)
	if err != nil || counts["cat-gold"] != 1 || counts["cat-metal"] != 1 || counts["cat-bracelet"] != 1 || counts["cat-digital"] != 0 {
		t.Fatalf("subtree counts %v, error %v", counts, err)
	}
	byCat, err = repo.GetProducts(ctx, ProductFilter{CategorySlug: "gold"})
	if err != nil || len(byCat) != 1 || byCat[0].ID != "prod-active-1" || byCat[0].CategorySlug != "gold-silver" {
		t.Fatalf("grandchild products %v, error %v", idsOf(byCat), err)
	}
	// D43: search logging writes the normalised term and catalog count.
	catalogCount := 1
	if err := repo.LogSearchEvent(ctx, "طلا", "central", 1, &catalogCount); err != nil {
		t.Fatalf("LogSearchEvent: %v", err)
	}
	var term string
	var rc, crc int
	if err := db.QueryRow(`SELECT term_normalized, result_count, catalog_result_count FROM search_queries ORDER BY id DESC LIMIT 1`).Scan(&term, &rc, &crc); err != nil || term != "طلا" || rc != 1 || crc != 1 {
		t.Fatalf("search_queries row = (%q, %d, %d) err %v", term, rc, crc, err)
	}
	// D43 rollup aggregates without writing anywhere (TODO U73).
	aggs, err := repo.RollupSearchQueries(ctx)
	if err != nil || len(aggs) != 1 || aggs[0].Searches != 1 {
		t.Fatalf("RollupSearchQueries = %+v (err %v), want 1 aggregate row", aggs, err)
	}
	// D40: dk facets from the tables.
	brands, err := repo.GetBrands(ctx)
	if err != nil || len(brands) != 1 || brands[0].TitleFa != "سامسونگ" {
		t.Fatalf("GetBrands = %+v (err %v)", brands, err)
	}
	catBrands, err := repo.GetCategoryBrandsBySlug(ctx, "mobile-phone")
	if err != nil || len(catBrands) != 1 {
		t.Fatalf("GetCategoryBrandsBySlug = %+v (err %v)", catBrands, err)
	}
	attrs, err := repo.GetCategoryAttributesBySlug(ctx, "mobile-phone")
	if err != nil || len(attrs) != 1 || len(attrs[0].Values) != 1 || attrs[0].Values[0].TitleFa != "Android" {
		t.Fatalf("GetCategoryAttributesBySlug = %+v (err %v)", attrs, err)
	}
	// A category that only groups descendants must still expose reusable
	// selector metadata through the explicit inherited fallback. Its own
	// definition remains empty, so callers can reliably tell the two cases
	// apart via the endpoint's inherited flag.
	parentOwn, err := repo.GetCategoryAttributesBySlug(ctx, "digital")
	if err != nil || len(parentOwn) != 0 {
		t.Fatalf("GetCategoryAttributesBySlug(digital) = %+v (err %v), want no own attrs", parentOwn, err)
	}
	parentInherited, err := repo.GetCategoryAttributesInherited(ctx, "digital")
	if err != nil || len(parentInherited) != 1 || parentInherited[0].Title != "سیستم عامل" || len(parentInherited[0].Values) != 1 {
		t.Fatalf("GetCategoryAttributesInherited(digital) = %+v (err %v)", parentInherited, err)
	}
	parentColors, err := repo.GetCategoryColorsInherited(ctx, "digital")
	if err != nil || len(parentColors) != 1 || parentColors[0].Title != "مشکی" || parentColors[0].HexCode != "#000000" {
		t.Fatalf("GetCategoryColorsInherited(digital) = %+v (err %v)", parentColors, err)
	}
	found, err := repo.SearchCategories(ctx, "موبایل")
	if err != nil || len(found) != 1 || found[0].ID != "cat-dk-1" {
		t.Fatalf("SearchCategories = %+v (err %v)", found, err)
	}
	if empty, _ := repo.SearchCategories(ctx, ""); len(empty) != 0 {
		t.Fatalf("SearchCategories(\"\") = %d, want empty", len(empty))
	}
	// D61: dossier serves dims, height, warranty, shipping mode.
	dossier, err := repo.GetCatalogReviewDossier(ctx, "prod-active-1")
	if err != nil || dossier == nil {
		t.Fatalf("GetCatalogReviewDossier = %+v (err %v)", dossier, err)
	}
	if dossier.ShippingMode != "central-warehouse" || dossier.Warranty != "۱۸ ماه گارانتی شرکتی" {
		t.Fatalf("dossier shipping/warranty = %q/%q", dossier.ShippingMode, dossier.Warranty)
	}
	if dossier.ProductHeightMm == nil || *dossier.ProductHeightMm != 40 || dossier.VariantCount != 2 {
		t.Fatalf("dossier height/variants = %v/%d", dossier.ProductHeightMm, dossier.VariantCount)
	}
	if dossier.ApprovalNote == "" {
		t.Fatalf("dossier approval note empty")
	}
	if missing, err := repo.GetCatalogReviewDossier(ctx, "no-such-id"); err != nil || missing != nil {
		t.Fatalf("GetCatalogReviewDossier unknown = %+v (err %v), want nil", missing, err)
	}
	_ = domain.Product{}
}

func idsOf(products []domain.Product) []string {
	out := []string{}
	for _, p := range products {
		out = append(out, p.ID)
	}
	return out
}
