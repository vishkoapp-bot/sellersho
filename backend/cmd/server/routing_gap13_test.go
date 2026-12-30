package main

// Gap 13 regression tests: ONE routing truth for supplier
// fulfilment. These run ONLY when GAP13_TEST_DATABASE_URL is set to
// a DISPOSABLE local Postgres (never the live database); otherwise
// they skip.
//
// Covered:
//   - a direct-only-enabled supplier's WAREHOUSE-flagged product
//     routes supplier_direct at creation (shipment + 'supplier'
//     origin row) — the divergence the queue's toggle semantics
//     exposed when creation read the product flag alone;
//   - both-enabled + direct flag stays direct;
//   - a supplier with NO shipping-method rows + a direct-flagged
//     product now routes WAREHOUSE with no shipment (the intended
//     behaviour change: the resolver's fail-safe);
//   - quote/order parity: a mixed cart quotes by RESOLVED routing,
//     and an order placed with that quoteId is not rejected with
//     shipping_quote_changed.

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/drup/platform/internal/testdb"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/tapin"
	_ "github.com/lib/pq"
)

type gap13Repos struct {
	db           *sql.DB
	orderRepo    *repository.OrderRepository
	catalogRepo  *repository.CatalogRepository
	storeRepo    *repository.StoreRepository
	shipmentRepo *repository.SupplierShipmentRepository
	pricingRepo  *repository.PricingRepository
	supplierRepo *repository.SupplierRepository
}

func gap13Setup(t *testing.T) *gap13Repos {
	t.Helper()
	dsn := os.Getenv("GAP13_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("GAP13_TEST_DATABASE_URL not set; skipping disposable-DB gap13 test")
	}
	db, err := testdb.Open(t, dsn)
	if err != nil {
		t.Fatalf("open test DB: %v", err)
	}
	if err := db.Ping(); err != nil {
		t.Fatalf("ping test DB: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	ddl := []string{
		`DROP TABLE IF EXISTS supplier_shipments, order_item_origins, order_items, orders, supplier_shipping_methods, suppliers, warehouses, store_products, store_product_overrides, store_niche_overrides, stores, product_images, product_variant_images, product_variants, product_niches, products, platform_settings CASCADE`,
		`CREATE TABLE platform_settings (id INT  DEFAULT 1 PRIMARY KEY, return_window_days INT DEFAULT 7 , shipping_base_rate BIGINT DEFAULT 0 , shipping_per_kg BIGINT DEFAULT 0 , volumetric_divisor BIGINT DEFAULT 5000 , default_item_weight_grams BIGINT DEFAULT 500 ,
			-- TEST-02: shape-compatible columns (shared-DB pollution repair)
			early_withdrawal_fee_pct NUMERIC,
			early_withdrawal_minimum_toman BIGINT NOT NULL DEFAULT 1000000 CONSTRAINT platform_settings_early_withdrawal_minimum_toman_check CHECK (early_withdrawal_minimum_toman BETWEEN 1 AND 9007199254740991),
			platform_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
			settlement_day INTEGER,
			supplier_contract_version INTEGER NOT NULL DEFAULT 2,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			attribution_model character varying(20) NOT NULL DEFAULT 'last_touch'::character varying,
			base_fee_f bigint NOT NULL DEFAULT 100000,
			central_campaign_budget bigint NOT NULL DEFAULT 0,
			central_profit_pct double precision NOT NULL DEFAULT 10,
			central_store_markup_percent numeric(5,2) NOT NULL DEFAULT 10,
			cookie_days integer NOT NULL DEFAULT 30,
			default_margin numeric(5,2) NOT NULL DEFAULT 20.00,
			default_markup_type character varying(10) NOT NULL DEFAULT 'percent'::character varying,
			default_markup_value numeric(10,2) NOT NULL DEFAULT 30,
			delivery_followup_trigger_days integer NOT NULL DEFAULT 10,
			delivery_hold_period_days integer NOT NULL DEFAULT 20,
			increase_cap_pct double precision NOT NULL DEFAULT 10,
			increase_locked boolean NOT NULL DEFAULT true,
			ippanel_api_key text NOT NULL DEFAULT ''::text,
			ippanel_base_url text NOT NULL DEFAULT 'https://edge.ippanel.com/v1'::text,
			ippanel_enabled boolean NOT NULL DEFAULT false,
			ippanel_pattern_code text NOT NULL DEFAULT ''::text,
			ippanel_sender text NOT NULL DEFAULT '+983000505'::text,
			max_dropshipper_margin_percent numeric(5,2) NOT NULL DEFAULT 100,
			max_profit_margin numeric(5,2) NOT NULL DEFAULT 35.00,
			min_profit_margin numeric(5,2) NOT NULL DEFAULT 5.00,
			packaging_tariffs jsonb,
			product_fee_overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
			referral_commission_percent numeric(5,2) NOT NULL DEFAULT 2.00,
			referral_is_enabled boolean NOT NULL DEFAULT true,
			referral_subject_to_delivery_lock boolean NOT NULL DEFAULT true,
			seller_contract_approval_digest text,
			supplier_contract_approval_digest text,
			seller_contract_text text NOT NULL DEFAULT ''::text,
			seller_contract_version integer NOT NULL DEFAULT 2,
			storage_fee_enabled boolean NOT NULL DEFAULT false,
			storage_fee_free_days integer NOT NULL DEFAULT 30,
			storage_fee_per_kg_day bigint NOT NULL DEFAULT 2000,
			storage_fee_per_m3_day bigint NOT NULL DEFAULT 8000,
			stuck_order_expiry_enabled boolean NOT NULL DEFAULT false,
			supplier_contract_text text NOT NULL DEFAULT ''::text,
			supplier_fee_overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
			supplier_return_postal_charge bigint,
			tapin_default_box_id text NOT NULL DEFAULT '4'::text,
			tapin_platform_shop_id text,
			tapin_platform_token text,
			tapin_tariff_url text,
			trial_catalog_quota integer NOT NULL DEFAULT 25,
			updated_at timestamp with time zone NOT NULL DEFAULT now(),
			wallet_min_withdrawal bigint NOT NULL DEFAULT 0,
			wallet_spend_enabled boolean NOT NULL DEFAULT true,
			wallet_withdraw_enabled boolean NOT NULL DEFAULT true,
			warehouse_tariffs jsonb NOT NULL DEFAULT '{}'::jsonb)`,
		`INSERT INTO platform_settings (id, return_window_days, shipping_base_rate, shipping_per_kg, volumetric_divisor, default_item_weight_grams) VALUES (1, 7, 100000, 20000, 5000, 500)`,
		`CREATE TABLE products (id VARCHAR(50) PRIMARY KEY, title VARCHAR(255) NOT NULL, slug VARCHAR(255) UNIQUE NOT NULL, category_slug VARCHAR(100), supplier_id VARCHAR(50), original_price BIGINT NOT NULL, supplier_base_cost BIGINT NOT NULL, platform_margin BIGINT NOT NULL DEFAULT 0, is_original BOOLEAN NOT NULL DEFAULT TRUE, stock INT NOT NULL DEFAULT 0, image_url TEXT, specs JSONB DEFAULT '{}'::jsonb, description TEXT, warehouse_name VARCHAR(100) DEFAULT 'انبار مرکزی تهران'::character varying , preparation_days INT DEFAULT 1, supplier_warranty VARCHAR(100), is_featured BOOLEAN DEFAULT FALSE, is_special_deal BOOLEAN DEFAULT FALSE, fulfillment_method VARCHAR(50) DEFAULT 'warehouse'::character varying , supply_option VARCHAR(50) DEFAULT '1day'::character varying , is_active BOOLEAN NOT NULL DEFAULT TRUE, brand TEXT NOT NULL DEFAULT '', spn_number BIGINT, length_mm INT, width_mm INT, height_mm INT, weight_grams INT, shipping_class TEXT NOT NULL DEFAULT 'standard', tax_class TEXT NOT NULL DEFAULT 'standard', origin_supplier_warehouse_id TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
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
		`CREATE TABLE stores (id VARCHAR(50) PRIMARY KEY, name VARCHAR(255) NOT NULL DEFAULT '', slug VARCHAR(255) NOT NULL DEFAULT '', owner_type VARCHAR(50) NOT NULL DEFAULT 'dropshipper', owner_name VARCHAR(255) NOT NULL DEFAULT '', owner_user_id VARCHAR(50), profit_margin_percent DOUBLE PRECISION NOT NULL DEFAULT 0, custom_store_margin_override DOUBLE PRECISION, is_margin_locked_by_admin BOOLEAN NOT NULL DEFAULT FALSE, active_plan_id VARCHAR(50) NOT NULL DEFAULT '', referral_code VARCHAR(100) NOT NULL DEFAULT '', referrer_seller_id VARCHAR(50), signed_contract_version INT NOT NULL DEFAULT 0, custom_domain VARCHAR(255) NOT NULL DEFAULT '', total_sales BIGINT NOT NULL DEFAULT 0, seller_deals_widget_config JSONB, template_id VARCHAR(100) NOT NULL DEFAULT '', template_config JSONB NOT NULL DEFAULT '{}'::jsonb, logo TEXT NOT NULL DEFAULT '', panel_config JSONB DEFAULT '{}'::jsonb , tagline TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', status VARCHAR(50) NOT NULL DEFAULT 'active', active_categories TEXT[] NOT NULL DEFAULT '{}', updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			-- TEST-02: shape-compatible columns (shared-DB pollution repair)
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			addon_section_title character varying(200),
			contract_signature_code text,
			owner_phone text NOT NULL DEFAULT ''::text,
			plan_expires_at timestamp with time zone,
			rejection_reason text,
			related_section_title character varying(200))`,
		// TEST-02 round 4: store_variant_visibility/defaults have
		// REFERENCES products(id) ON DELETE CASCADE, so the DROP TABLE
		// ... products ... CASCADE above drops them too. Recreate them
		// verbatim from migrations 202611130003/202611130005, or
		// SaveStoreProducts (seller panel) 500s on a missing table.
		`CREATE TABLE IF NOT EXISTS store_variant_visibility (store_id VARCHAR(50) NOT NULL REFERENCES stores(id) ON DELETE CASCADE, product_id VARCHAR(50) NOT NULL REFERENCES products(id) ON DELETE CASCADE, variant_id UUID NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE, is_visible BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (store_id, product_id, variant_id))`,
		`CREATE INDEX IF NOT EXISTS idx_store_variant_visibility_store_product ON store_variant_visibility (store_id, product_id)`,
		`CREATE TABLE IF NOT EXISTS store_variant_defaults (store_id VARCHAR(50) NOT NULL REFERENCES stores(id) ON DELETE CASCADE, product_id VARCHAR(50) NOT NULL REFERENCES products(id) ON DELETE CASCADE, variant_id UUID NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (store_id, product_id))`,
		`CREATE INDEX IF NOT EXISTS idx_store_variant_defaults_variant ON store_variant_defaults (variant_id)`,
		`CREATE TABLE store_product_overrides (store_id VARCHAR(50) NOT NULL, product_id VARCHAR(50) NOT NULL, override_value DOUBLE PRECISION NOT NULL DEFAULT 0, mode VARCHAR(20) NOT NULL DEFAULT 'percent')`,
		`CREATE TABLE store_niche_overrides (store_id VARCHAR(50) NOT NULL, niche_id VARCHAR(50) NOT NULL, override_value DOUBLE PRECISION NOT NULL DEFAULT 0, mode VARCHAR(20) NOT NULL DEFAULT 'percent')`,
		// approval_status: read by the gap-12 suspension pre-check in
		// handleCreateOrder. tapin_shop_id/token: read by the Tapin
		// quote step (NULL = not connected, formula price stands).
		`CREATE TABLE suppliers (id TEXT PRIMARY KEY, owner_user_id TEXT, approval_status TEXT NOT NULL DEFAULT 'approved', tapin_shop_id TEXT, tapin_token TEXT,
			-- TEST-02: shape-compatible columns (shared-DB pollution repair)
			name VARCHAR(200) NOT NULL DEFAULT '',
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
			total_products integer DEFAULT 0,
			warehouse_city_confirmed boolean NOT NULL DEFAULT false,
			warehouse_city_source character varying(20))`,
		`CREATE TABLE supplier_shipping_methods (owner_user_id TEXT NOT NULL, method TEXT NOT NULL, PRIMARY KEY(owner_user_id, method), status TEXT  DEFAULT 'disabled'::text NOT NULL, requested_at TIMESTAMPTZ, decided_at TIMESTAMPTZ, decided_by TEXT,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			created_at timestamp with time zone NOT NULL DEFAULT now())`,
		`CREATE TABLE warehouses (id TEXT PRIMARY KEY, name TEXT UNIQUE, province_name TEXT, city_name TEXT, priority INT NOT NULL DEFAULT 100, is_active BOOLEAN NOT NULL DEFAULT TRUE,
			-- TEST-02: shape-compatible columns (shared-DB pollution repair)
			tapin_province_id INTEGER NOT NULL DEFAULT 0,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			capacity_m3_total numeric(10,3),
			capacity_units_total integer,
			created_at timestamp with time zone NOT NULL DEFAULT now(),
			is_receiving_open boolean NOT NULL DEFAULT true,
			tapin_city_id integer,
			updated_at timestamp with time zone NOT NULL DEFAULT now())`,
		`CREATE TABLE orders (
			id VARCHAR(50) PRIMARY KEY, customer_user_id UUID, order_number VARCHAR(30), store_id TEXT, store_name TEXT,
			total_amount BIGINT NOT NULL DEFAULT 0, discount_amount BIGINT NOT NULL DEFAULT 0, seller_discount_amount BIGINT NOT NULL DEFAULT 0, discount_code TEXT, coupon_discount_amount BIGINT,
			payable_amount BIGINT NOT NULL DEFAULT 0, payment_method TEXT DEFAULT 'cash'::character varying , payment_status TEXT DEFAULT 'pending'::character varying ,
			customer_full_name TEXT, customer_phone TEXT, customer_province TEXT, customer_city TEXT,
			customer_address TEXT, customer_postal_code TEXT, status TEXT DEFAULT 'processing'::character varying , tracking_code VARCHAR(50),
			shipping_cost BIGINT NOT NULL DEFAULT 0, dropshipper_profit BIGINT NOT NULL DEFAULT 0,
			platform_profit BIGINT NOT NULL DEFAULT 0, referral_commission BIGINT NOT NULL DEFAULT 0,
			referral_commission_released BOOLEAN NOT NULL DEFAULT FALSE, referrer_seller_id TEXT,
			profit_released BOOLEAN NOT NULL DEFAULT FALSE, profit_released_at TIMESTAMPTZ,
			shipped_at TIMESTAMPTZ, confirmed_at TIMESTAMPTZ, disputed_at TIMESTAMPTZ,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			fulfillment_method TEXT DEFAULT 'warehouse'::character varying , wallet_amount BIGINT NOT NULL DEFAULT 0, gateway_amount BIGINT NOT NULL DEFAULT 0,
			platform_addon_amount BIGINT NOT NULL DEFAULT 0, supplier_addon_amount BIGINT NOT NULL DEFAULT 0,
			inventory_captured BOOLEAN NOT NULL DEFAULT FALSE, packaging_length_mm INT, packaging_width_mm INT,
			packaging_height_mm INT, dispute_reason TEXT, carrier TEXT, tracking_number TEXT,
			shipping_label TEXT, packed_at TIMESTAMPTZ, box_size TEXT, weight_grams INT,
			idempotency_key TEXT, return_window_ends_at TIMESTAMPTZ, shipping_quote_id TEXT
		,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			payment_expires_at timestamp with time zone DEFAULT (now() + '00:15:00'::interval))`,
		`CREATE TABLE order_items (
			id TEXT  DEFAULT gen_random_uuid() PRIMARY KEY, order_id TEXT, product_id TEXT, quantity INT DEFAULT 1 ,
			wholesale_cost BIGINT, platform_fee BIGINT, seller_margin BIGINT, final_unit_price BIGINT, discount_amount BIGINT NOT NULL DEFAULT 0,
			variant_id UUID, variant_name TEXT, variant_spnc TEXT
		,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			pricing_policy_version text NOT NULL DEFAULT 'legacy-unversioned'::text,
			product_title_snapshot text)`,
		`CREATE TABLE order_item_origins (id TEXT PRIMARY KEY, order_id TEXT, order_item_id TEXT, leg_index INT, origin_type TEXT, supplier_id TEXT, warehouse_id TEXT, supplier_warehouse_id TEXT, origin_label TEXT, quantity INT,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			created_at timestamp with time zone NOT NULL DEFAULT now())`,
		`CREATE TABLE supplier_shipments (supplier_warehouse_id text,shipping_fare bigint,id TEXT PRIMARY KEY, order_id TEXT, supplier_id TEXT, shipping_address JSONB, customer_phone TEXT, customer_name TEXT, status TEXT DEFAULT 'pending'::character varying , created_at TIMESTAMPTZ DEFAULT now() , updated_at TIMESTAMPTZ DEFAULT now() ,
			-- TEST-02: shape-compatible columns (shared-DB pollution repair)
			tracking_number VARCHAR(255),
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			carrier character varying(100),
			delivered_at timestamp with time zone,
			packaging_height_mm integer,
			packaging_length_mm integer,
			packaging_width_mm integer,
			send_price bigint,
			shipped_at timestamp with time zone,
			supplier_notes text,
			tapin_box_id text,
			tapin_last_status text,
			tapin_register_attempted_at timestamp with time zone,
			tapin_registered_at timestamp with time zone,
			tapin_service text)`,
		// Central store: order routing is supplier-side, so the
		// store is central to keep margin/discount machinery out.
		`INSERT INTO stores (id,name,slug,owner_type,panel_config,seller_deals_widget_config) VALUES ('store-central','مرکزی','central','central','{}'::jsonb,'null'::jsonb)`,
		`INSERT INTO suppliers (id, owner_user_id, approval_status) VALUES ('sup-direct-only','owner-direct','approved'), ('sup-both','owner-both','approved'), ('sup-none','owner-none','approved')`,
		// direct-only: direct enabled, warehouse disabled.
		`INSERT INTO supplier_shipping_methods (owner_user_id, method, status) VALUES ('owner-direct','direct','enabled'), ('owner-direct','warehouse','disabled')`,
		// both-enabled.
		`INSERT INTO supplier_shipping_methods (owner_user_id, method, status) VALUES ('owner-both','direct','enabled'), ('owner-both','warehouse','enabled')`,
		// sup-none deliberately has NO method rows.
		`INSERT INTO warehouses (id, name, province_name, city_name) VALUES ('wh-central','انبار مرکزی تهران','تهران','تهران')`,
		`INSERT INTO products (id,title,slug,category_slug,supplier_id,original_price,supplier_base_cost,platform_margin,is_original,stock,image_url,description,warehouse_name,preparation_days,supplier_warranty,is_featured,is_special_deal,fulfillment_method,supply_option,is_active,brand,spn_number) VALUES ('p-wh-directonly','کالای انباری مستقیم‌فعال','wh-directonly','digital','sup-direct-only',12000000,10000000,0,TRUE,10,'img','desc','انبار مرکزی تهران',1,'گارانتی',FALSE,FALSE,'warehouse','1day',TRUE,'برند',50000001)`,
		`INSERT INTO products (id,title,slug,category_slug,supplier_id,original_price,supplier_base_cost,platform_margin,is_original,stock,image_url,description,warehouse_name,preparation_days,supplier_warranty,is_featured,is_special_deal,fulfillment_method,supply_option,is_active,brand,spn_number) VALUES ('p-direct-both','کالای مستقیم هردوفعال','direct-both','digital','sup-both',12000000,10000000,0,TRUE,10,'img','desc','انبار تأمین‌کننده',1,'گارانتی',FALSE,FALSE,'supplier_direct','1day',TRUE,'برند',50000002)`,
		`INSERT INTO products (id,title,slug,category_slug,supplier_id,original_price,supplier_base_cost,platform_margin,is_original,stock,image_url,description,warehouse_name,preparation_days,supplier_warranty,is_featured,is_special_deal,fulfillment_method,supply_option,is_active,brand,spn_number) VALUES ('p-direct-none','کالای مستقیم بدون روش','direct-none','digital','sup-none',12000000,10000000,0,TRUE,10,'img','desc','انبار تأمین‌کننده',1,'گارانتی',FALSE,FALSE,'supplier_direct','1day',TRUE,'برند',50000003)`,
		`INSERT INTO products (id,title,slug,category_slug,supplier_id,original_price,supplier_base_cost,platform_margin,is_original,stock,image_url,description,warehouse_name,preparation_days,supplier_warranty,is_featured,is_special_deal,fulfillment_method,supply_option,is_active,brand,spn_number) VALUES ('p-wh-none','کالای انباری بدون روش','wh-none','digital','sup-none',12000000,10000000,0,TRUE,10,'img','desc','انبار مرکزی تهران',1,'گارانتی',FALSE,FALSE,'warehouse','1day',TRUE,'برند',50000004)`,
	}
	for _, q := range ddl {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("DDL/seed failed: %v\n%s", err, q)
		}
	}
	if _, err := db.Exec(`INSERT INTO users(id,mobile,full_name) VALUES('11111111-1111-1111-1111-111111111111','09120000000','checkout test') ON CONFLICT(id) DO NOTHING`); err != nil {
		t.Fatal(err)
	}
	prepareShippingInventoryFixture(t, db)
	newTapinMock(t)
	cipher, err := tapin.NewTokenCipher("gap13-warehouse-fixture")
	if err != nil {
		t.Fatal(err)
	}
	secret, err := cipher.EncryptToken("jwt fixture-post-token")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE products SET length_mm=100,width_mm=100,height_mm=100,weight_grams=500;
 DELETE FROM tapin_geo_snapshots WHERE kind='tree';
 INSERT INTO tapin_geo_snapshots(kind,payload) VALUES('tree','[{"code":1,"title":"تهران","cities":[{"code":1,"title":"تهران"}]},{"code":26,"title":"قم","cities":[{"code":170,"title":"قم"}]}]');
 INSERT INTO tapin_boxes(id,title,length_cm,width_cm,height_cm,sort) VALUES('4','test',30,20,20,0) ON CONFLICT(id) DO NOTHING`); err != nil {
		t.Fatal(err)
	}
	for _, row := range [][2]string{{"swh-direct-only", "sup-direct-only"}, {"swh-both", "sup-both"}} {
		if _, err := db.Exec(`INSERT INTO supplier_warehouses(id,supplier_id,name,province_name,city_name) VALUES($1,$2,'انبار تأمین‌کننده','تهران','تهران') ON CONFLICT(id) DO NOTHING`, row[0], row[1]); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = db.Exec(`UPDATE supplier_warehouses SET tapin_shop_id=id,tapin_token_encrypted=$1,tapin_province_id=1,tapin_city_id=1 WHERE id IN ('swh-direct-only','swh-both')`, secret); err != nil {
		t.Fatal(err)
	}
	configureCentralPickup(t, db, cipher)
	seedShippingInventoryFixtureLot(t, db, "p-wh-directonly", "sup-direct-only", "", "swh-direct-only", 10)
	seedShippingInventoryFixtureLot(t, db, "p-direct-both", "sup-both", "", "swh-both", 10)
	seedShippingInventoryFixtureLot(t, db, "p-direct-none", "sup-none", "wh-central", "", 10)
	seedShippingInventoryFixtureLot(t, db, "p-wh-none", "sup-none", "wh-central", "", 10)
	return &gap13Repos{
		db:           db,
		orderRepo:    repository.NewOrderRepository(db),
		catalogRepo:  repository.NewCatalogRepository(db),
		storeRepo:    repository.NewStoreRepository(db),
		shipmentRepo: repository.NewSupplierShipmentRepository(db),
		pricingRepo:  repository.NewPricingRepository(db),
		supplierRepo: repository.NewSupplierRepository(db).WithTapinCipher(cipher),
	}
}

const gap13UserID = "11111111-1111-1111-1111-111111111111"

func gap13CreateOrder(t *testing.T, rp *gap13Repos, body string) *httptest.ResponseRecorder {
	t.Helper()
	claims := &auth.UserClaims{UserID: gap13UserID, Mobile: "09120000000", Role: "customer", Capabilities: []string{"customer"}}
	ctx := context.WithValue(context.Background(), userClaimsKey, claims)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/orders", strings.NewReader(body))
	req = req.WithContext(ctx)
	rec := httptest.NewRecorder()
	handleCreateOrder(rec, req, ctx, rp.orderRepo, rp.catalogRepo, rp.storeRepo, rp.shipmentRepo, rp.pricingRepo, rp.supplierRepo, rp.db)
	return rec
}

func gap13OrderBody(items, shippingQuoteID string) string {
	q := ""
	if shippingQuoteID != "" {
		q = `,"shippingQuoteId":"` + shippingQuoteID + `"`
	}
	return `{"storeId":"central","paymentMethod":"cash","customerInfo":{"fullName":"مشتری تست","phone":"09120000000","province":"تهران","city":"تهران","address":"خیابان تست ۱","postalCode":"1234567890"},"items":[` + items + `]` + q + `}`
}

// gap13QuoteID obtains a real shipping quote for the given items via
// handleShippingQuote (same pattern as TestGap13QuoteOrderParity) and
// returns its quoteId. Since the P1-3 shipping gate, order creation
// requires a quoteId — tests that assert 201 must pass one.
func gap13QuoteID(t *testing.T, rp *gap13Repos, itemsJSON string) string {
	t.Helper()
	claims := &auth.UserClaims{UserID: gap13UserID, Mobile: "09120000000", Role: "customer", Capabilities: []string{"customer"}}
	ctx := context.WithValue(context.Background(), userClaimsKey, claims)
	qreq := httptest.NewRequest(http.MethodPost, "/api/v1/shipping/quote", strings.NewReader(
		`{"items":[`+itemsJSON+`],"destination":{"province":"تهران","city":"تهران","address":"خیابان تست ۱","postalCode":"1234567890"}}`))
	qreq = qreq.WithContext(ctx)
	qrec := httptest.NewRecorder()
	handleShippingQuote(qrec, qreq, ctx, rp.catalogRepo, rp.supplierRepo, rp.db)
	if qrec.Code != http.StatusOK {
		t.Fatalf("quote status = %d, body %s", qrec.Code, qrec.Body.String())
	}
	var quote struct {
		QuoteID string `json:"quoteId"`
	}
	if err := json.Unmarshal(qrec.Body.Bytes(), &quote); err != nil || quote.QuoteID == "" {
		t.Fatalf("decode quote: %v (%s)", err, qrec.Body.String())
	}
	return quote.QuoteID
}

func gap13OrderID(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	if rec.Code != http.StatusCreated {
		t.Fatalf("create order status = %d, body %s", rec.Code, rec.Body.String())
	}
	var out struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || out.ID == "" {
		t.Fatalf("decode order response: %v (%s)", err, rec.Body.String())
	}
	return out.ID
}

func gap13AssertOrderRouting(t *testing.T, rp *gap13Repos, orderID, wantFulfillment, wantOriginType, wantShipmentSupplier string) {
	t.Helper()
	ctx := context.Background()
	var fulfillment string
	if err := rp.db.QueryRowContext(ctx, `SELECT fulfillment_method FROM orders WHERE id = $1`, orderID).Scan(&fulfillment); err != nil {
		t.Fatalf("read order fulfillment: %v", err)
	}
	if fulfillment != wantFulfillment {
		t.Fatalf("order fulfillment = %q, want %q", fulfillment, wantFulfillment)
	}
	var originType string
	var originQty int
	if err := rp.db.QueryRowContext(ctx, `SELECT origin_type, quantity FROM order_item_origins WHERE order_id = $1`, orderID).Scan(&originType, &originQty); err != nil {
		t.Fatalf("read origin row: %v", err)
	}
	if originType != wantOriginType || originQty != 1 {
		t.Fatalf("origin = (%q, %d), want (%q, 1)", originType, originQty, wantOriginType)
	}
	var shipments int
	if err := rp.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM supplier_shipments WHERE order_id = $1`, orderID).Scan(&shipments); err != nil {
		t.Fatalf("count shipments: %v", err)
	}
	if wantShipmentSupplier == "" {
		if shipments != 0 {
			t.Fatalf("shipments = %d, want 0", shipments)
		}
		return
	}
	if shipments != 1 {
		t.Fatalf("shipments = %d, want 1", shipments)
	}
	var sup string
	if err := rp.db.QueryRowContext(ctx, `SELECT supplier_id FROM supplier_shipments WHERE order_id = $1`, orderID).Scan(&sup); err != nil {
		t.Fatalf("read shipment supplier: %v", err)
	}
	if sup != wantShipmentSupplier {
		t.Fatalf("shipment supplier = %q, want %q", sup, wantShipmentSupplier)
	}
}

// The headline divergence: direct-only supplier + warehouse-flagged
// product must route direct at creation (the queue always said so).
func TestGap13DirectOnlySupplierWarehouseFlagRoutesDirect(t *testing.T) {
	rp := gap13Setup(t)
	rec := gap13CreateOrder(t, rp, gap13OrderBody(`{"productId":"p-wh-directonly","quantity":1}`, gap13QuoteID(t, rp, `{"productId":"p-wh-directonly","quantity":1}`)))
	orderID := gap13OrderID(t, rec)
	gap13AssertOrderRouting(t, rp, orderID, "supplier_direct", "supplier", "sup-direct-only")
	// The warehouse leg identity must NOT be stamped on a supplier
	// origin, and the origin must carry the supplier id.
	var whID sql.NullString
	var supID string
	if err := rp.db.QueryRowContext(context.Background(), `SELECT warehouse_id, supplier_id FROM order_item_origins WHERE order_id = $1`, orderID).Scan(&whID, &supID); err != nil {
		t.Fatalf("read origin ids: %v", err)
	}
	if whID.Valid || supID != "sup-direct-only" {
		t.Fatalf("origin ids = (warehouse %v, supplier %q), want (NULL, sup-direct-only)", whID, supID)
	}
}

// Both methods enabled: the product flag decides — direct flag
// stays direct.
func TestGap13BothEnabledDirectFlagStaysDirect(t *testing.T) {
	rp := gap13Setup(t)
	rec := gap13CreateOrder(t, rp, gap13OrderBody(`{"productId":"p-direct-both","quantity":1}`, gap13QuoteID(t, rp, `{"productId":"p-direct-both","quantity":1}`)))
	orderID := gap13OrderID(t, rec)
	gap13AssertOrderRouting(t, rp, orderID, "supplier_direct", "supplier", "sup-both")
}

// INTENDED BEHAVIOUR CHANGE: a supplier with no shipping-method
// rows used to ship direct-flagged products direct (creation read
// the flag alone). The single resolver's fail-safe routes them to
// the warehouse instead: no shipment, a 'warehouse' origin whose
// warehouse_id resolves by name.
func TestGap13RowlessSupplierDirectFlagFallsToWarehouse(t *testing.T) {
	rp := gap13Setup(t)
	rec := gap13CreateOrder(t, rp, gap13OrderBody(`{"productId":"p-direct-none","quantity":1}`, gap13QuoteID(t, rp, `{"productId":"p-direct-none","quantity":1}`)))
	orderID := gap13OrderID(t, rec)
	gap13AssertOrderRouting(t, rp, orderID, "warehouse", "warehouse", "")
}

// Quote/order parity: the standalone quote groups a mixed cart by
// RESOLVED routing (one supplier leg for the direct-only supplier's
// warehouse-flagged product + one warehouse leg), and an order
// placed with that quoteId recomputes the identical quote — no
// shipping_quote_changed.
func TestGap13QuoteOrderParity(t *testing.T) {
	rp := gap13Setup(t)
	items := `{"productId":"p-wh-directonly","quantity":1},{"productId":"p-wh-none","quantity":1}`

	claims := &auth.UserClaims{UserID: gap13UserID, Mobile: "09120000000", Role: "customer", Capabilities: []string{"customer"}}
	ctx := context.WithValue(context.Background(), userClaimsKey, claims)
	qreq := httptest.NewRequest(http.MethodPost, "/api/v1/shipping/quote", strings.NewReader(
		`{"items":[{"productId":"p-wh-directonly","quantity":1},{"productId":"p-wh-none","quantity":1}],"destination":{"province":"تهران","city":"تهران","address":"خیابان تست ۱","postalCode":"1234567890"}}`))
	qreq = qreq.WithContext(ctx)
	qrec := httptest.NewRecorder()
	handleShippingQuote(qrec, qreq, ctx, rp.catalogRepo, rp.supplierRepo, rp.db)
	if qrec.Code != http.StatusOK {
		t.Fatalf("quote status = %d, body %s", qrec.Code, qrec.Body.String())
	}
	var quote struct {
		QuoteID       string `json:"quoteId"`
		TotalShipping int64  `json:"totalShipping"`
		Legs          []struct {
			OriginID string `json:"originId"`
		} `json:"legs"`
	}
	if err := json.Unmarshal(qrec.Body.Bytes(), &quote); err != nil {
		t.Fatalf("decode quote: %v", err)
	}
	if len(quote.Legs) != 2 {
		t.Fatalf("quote legs = %d, want 2 (supplier leg + warehouse leg): %s", len(quote.Legs), qrec.Body.String())
	}
	origins := map[string]bool{}
	for _, leg := range quote.Legs {
		origins[leg.OriginID] = true
	}
	if !origins["supplier-warehouse:swh-direct-only"] || !origins["warehouse:wh-central"] {
		t.Fatalf("quote leg origins = %v, want the exact supplier and central warehouse IDs", origins)
	}

	rec := gap13CreateOrder(t, rp, gap13OrderBody(items, quote.QuoteID))
	orderID := gap13OrderID(t, rec)
	var shippingCost int64
	var storedQuoteID string
	if err := rp.db.QueryRowContext(context.Background(), `SELECT shipping_cost, shipping_quote_id FROM orders WHERE id = $1`, orderID).Scan(&shippingCost, &storedQuoteID); err != nil {
		t.Fatalf("read order shipping: %v", err)
	}
	if shippingCost != quote.TotalShipping || storedQuoteID != quote.QuoteID {
		t.Fatalf("order shipping = (%d, %q), want quote (%d, %q)", shippingCost, storedQuoteID, quote.TotalShipping, quote.QuoteID)
	}
	// The mixed order carries one origin of each type, on distinct
	// legs.
	rows, err := rp.db.QueryContext(context.Background(), `SELECT origin_type, leg_index FROM order_item_origins WHERE order_id = $1 ORDER BY leg_index`, orderID)
	if err != nil {
		t.Fatalf("read origins: %v", err)
	}
	defer rows.Close()
	seen := map[string]int{}
	for rows.Next() {
		var ot string
		var li int
		if err := rows.Scan(&ot, &li); err != nil {
			t.Fatalf("scan origin: %v", err)
		}
		seen[ot] = li
	}
	if len(seen) != 2 {
		t.Fatalf("origin types = %v, want supplier + warehouse", seen)
	}
	if seen["supplier"] == seen["warehouse"] {
		t.Fatalf("origin leg indexes collide: %v", seen)
	}
}

func TestGap13ShippingMethodLifecycle(t *testing.T) {
	rp := gap13Setup(t)
	var owner string
	if err := rp.db.QueryRow(`INSERT INTO users(mobile,full_name,role) VALUES ('09000009112','Shipping fixture','supplier') RETURNING id`).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	defer rp.db.Exec(`DELETE FROM users WHERE id=$1`, owner)
	if _, err := rp.db.Exec(`UPDATE suppliers SET owner_user_id=$1 WHERE id='sup-direct-only'`, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := rp.db.Exec(`UPDATE supplier_shipping_methods SET owner_user_id=$1 WHERE owner_user_id='owner-direct'`, owner); err != nil {
		t.Fatal(err)
	}
	h := &SupplierHandlers{supplierRepo: rp.supplierRepo}
	call := func(handler http.HandlerFunc, body string, want int) *httptest.ResponseRecorder {
		t.Helper()
		req := proposeRequest(t, "sup-direct-only", body)
		if body == "" {
			req.Method = "GET"
		}
		rec := httptest.NewRecorder()
		handler(rec, req)
		if rec.Code != want {
			t.Fatalf("status %d, expected %d: %s", rec.Code, want, rec.Body.String())
		}
		return rec
	}
	rec := httptest.NewRecorder()
	h.HandleGetSupplierShippingMethods(rec, proposeRequest(t, "sup-none", ""))
	var methods []repository.SupplierShippingMethod
	if err := json.Unmarshal(rec.Body.Bytes(), &methods); err != nil || len(methods) != 2 || methods[0].Status != "disabled" || methods[1].Status != "disabled" {
		t.Fatalf("new supplier: %s", rec.Body.String())
	}
	request := h.HandleRequestSupplierShippingMethod
	decide := h.HandleAdminSuppliersShippingMethods
	const ask = `{"method":"warehouse"}`
	const deny = `{"supplierId":"sup-direct-only","method":"warehouse","status":"disabled"}`
	const approve = `{"supplierId":"sup-direct-only","method":"warehouse","status":"enabled"}`
	call(request, `{"method":"unknown"}`, 400)
	call(request, ask, 200)
	call(request, ask, 409)
	call(decide, deny, 200)
	call(request, ask, 200)
	pending := call(h.HandleGetSupplierShippingMethods, "", 200)
	if err := json.Unmarshal(pending.Body.Bytes(), &methods); err != nil || len(methods) != 2 || methods[1].Status != "requested" || methods[1].DecidedAt != nil {
		t.Fatalf("pending: %s", pending.Body.String())
	}
	const line = `{"productId":"p-wh-directonly","quantity":1}`
	old := gap13QuoteID(t, rp, line)
	seedShippingInventoryFixtureLot(t, rp.db, "p-wh-directonly", "sup-direct-only", "wh-central", "", 10)
	call(decide, approve, 200)
	call(decide, approve, 409)
	var decisions int
	if err := rp.db.QueryRow(`SELECT count(*) FROM notification_outbox WHERE recipient_user_id=$1 AND payload->>'request_id'=$2 AND payload->>'supplier_id'='sup-direct-only' AND payload->>'panel'='supplier'`, owner, owner+":warehouse").Scan(&decisions); err != nil || decisions != 2 {
		t.Fatalf("shipping decisions %d %v", decisions, err)
	}
	call(request, ask, 409)
	if result := gap13CreateOrder(t, rp, gap13OrderBody(line, old)); result.Code != http.StatusBadRequest || !strings.Contains(result.Body.String(), "shipping_quote_changed") {
		t.Fatalf("stale routing: %d %s", result.Code, result.Body.String())
	}
	fresh := gap13QuoteID(t, rp, line)
	id := gap13OrderID(t, gap13CreateOrder(t, rp, gap13OrderBody(line, fresh)))
	call(decide, deny, 200)
	gap13AssertOrderRouting(t, rp, id, "warehouse", "warehouse", "")
}

func TestGap13MethodsReadFailure(t *testing.T) {
	rp := gap13Setup(t)
	const line = `{"productId":"p-wh-directonly","quantity":1}`
	quote := gap13QuoteID(t, rp, line)
	if _, err := rp.db.Exec("ALTER TABLE supplier_shipping_methods RENAME COLUMN method TO unavailable"); err != nil {
		t.Fatal(err)
	}
	if _, err := resolveQuoteLines(context.Background(), rp.catalogRepo, rp.supplierRepo, []shippingQuoteItemReq{{ProductID: "p-wh-directonly", Quantity: 1}}); err != errShippingMethodsUnavailable {
		t.Fatalf("unexpected quote result %v", err)
	}
	if rec := gap13CreateOrder(t, rp, gap13OrderBody(line, quote)); rec.Code != 503 {
		t.Fatalf("order %d %s", rec.Code, rec.Body.String())
	}
}
