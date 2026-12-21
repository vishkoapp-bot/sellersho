package main

import (
	"encoding/json"
	"net/http"
	"os"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

const partnerProductsPath = "/api/v1/public/partner-products"

func TestPartnerProductsRejectsPrivateScopes(t *testing.T) {
	mux := http.NewServeMux()
	jwt := auth.NewJWTService(uuid.NewString())
	registerPartnerCampaignRoutes(mux, jwt, testdb.NoConnections(t))
	campaignCall(t, mux, jwt, "", "PUT", partnerProductsPath, "", 405)
	for _, query := range []string{"storeSlug=other", "includeInactive=1", "ids=private", "search=raw", "limit=500"} {
		campaignCall(t, mux, jwt, "seller", "GET", partnerProductsPath+"?"+query, "", 400)
	}
	campaignCall(t, mux, jwt, "", "GET", partnerProductsPath, "", 500)
}

func TestPartnerProductsOnlyPublicInStockCandidates(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	exec := func(q string) {
		t.Helper()
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	// Temporary relations isolate the feed from other integration tests,
	// including older fixtures that rebuild the real catalog in this suite.
	exec(`CREATE TEMP TABLE stores (id text PRIMARY KEY, slug text, owner_type text, status text);
		INSERT INTO stores VALUES ('main','central','central','active'),('other','other','dropshipper','active');
		CREATE TEMP TABLE categories (slug text PRIMARY KEY, title text, is_active bool);
		INSERT INTO categories VALUES ('home','خانه',true),('tech','دیجیتال',true),('hidden','پنهان',false);
		CREATE TEMP TABLE suppliers (id text PRIMARY KEY, approval_status text);
		INSERT INTO suppliers VALUES ('private-id','approved'),('hold','suspended'),('waiting','pending_approval');
		CREATE TEMP TABLE products (
			id text PRIMARY KEY, title text, image_url text DEFAULT '/static/uploads/products/actual.webp',
			stock int DEFAULT 3, supplier_id text DEFAULT 'private-id', supplier_base_cost bigint DEFAULT 91721,
			original_price bigint DEFAULT 147000, is_active bool DEFAULT true, category_slug text DEFAULT 'home',
			is_featured bool DEFAULT false, created_at timestamptz DEFAULT now(), product_type text DEFAULT 'legacy',
			schema_version int DEFAULT 0);
		CREATE TEMP TABLE product_variants (
			id text PRIMARY KEY, product_id text, stock int, min_cart_qty int, variant_name text,
			is_active bool DEFAULT true, attributes jsonb DEFAULT '{}', inventory_mode text DEFAULT 'tracked',
			supplier_base_cost bigint DEFAULT 91721);
		CREATE TEMP TABLE product_niches (product_id text, niche_id text);
		INSERT INTO product_niches VALUES ('ready','niche-home'),('with-sku','niche-digital');
		CREATE TEMP TABLE niches (id text PRIMARY KEY, title text);
		INSERT INTO niches VALUES ('niche-home','لوازم خانه'),('niche-digital','کالای دیجیتال');
		CREATE TEMP TABLE store_variant_visibility(store_id text,product_id text,variant_id text,is_visible bool);
		CREATE TEMP TABLE platform_settings (id int,platform_pct numeric,central_profit_pct numeric,max_profit_margin numeric);
		INSERT INTO platform_settings VALUES (1,10,12,25);
		CREATE TEMP TABLE platform_pct_products (product_id text,pct numeric);
		CREATE TEMP TABLE platform_pct_categories (category_slug text,pct numeric);
		CREATE TEMP TABLE product_margin_ceilings (product_id text,max_margin_pct numeric);
		CREATE TEMP TABLE public_catalog_generations (generation bigint);
		INSERT INTO public_catalog_generations VALUES (1);
		CREATE TEMP TABLE catalog_public_prices (store_id text,valid_until timestamptz);
		INSERT INTO products(id,title) VALUES ('ready','چراغ'),('prod-1','Seed'),('demo-a','Demo'),
			('draft','Draft'),('free','Free'),('blocked','Blocked'),('pending','Pending'),('orphan','Orphan'),
			('empty','Empty'),('category-off','Hidden'),('bad-img','Bad'),('protocol-relative','Bad'),
			('unsafe-title','<script>'),('zero-cost','Zero'),('unpriceable','No price'),('','Missing ID'),
			('with-sku','لوازم دیجیتال'),('hidden-sku','Hidden SKU'),('short','Below minimum'),
			('placeholder','Placeholder'),('no-sku','Missing SKU'),('inactive-sku','Inactive SKU');
		UPDATE products SET is_active=false WHERE id='draft';
		UPDATE products SET supplier_id='hold' WHERE id='blocked';
		UPDATE products SET supplier_id='waiting' WHERE id='pending';
		UPDATE products SET supplier_id=NULL WHERE id='orphan';
		UPDATE products SET supplier_base_cost=0 WHERE id='zero-cost';
		UPDATE products SET supplier_base_cost=-1 WHERE id='free';
		UPDATE products SET original_price=-1 WHERE id='unpriceable';
		UPDATE products SET category_slug='hidden' WHERE id='category-off';
		UPDATE products SET image_url='/static/uploads/products/a.webp?token=private' WHERE id='bad-img';
		UPDATE products SET image_url='//example.invalid/a.webp' WHERE id='protocol-relative';
		UPDATE products SET stock=0,category_slug='tech' WHERE id IN ('empty','with-sku');
		UPDATE products SET product_type='variable',schema_version=2 WHERE id IN
			('with-sku','hidden-sku','short','placeholder','no-sku','inactive-sku');
		INSERT INTO product_variants(id,product_id,stock,min_cart_qty,variant_name) VALUES
			('a','with-sku',2,2,'Red'),('b','hidden-sku',5,1,'Red'),('c','short',1,2,'Red'),
			('d','placeholder',9,1,'پیش‌فرض'),('e','inactive-sku',5,1,'Red');
		UPDATE product_variants SET is_active=false WHERE id='e';
		INSERT INTO store_variant_visibility VALUES ('main','hidden-sku','b',false),('other','with-sku','a',false)`)
	mux := http.NewServeMux()
	jwt := auth.NewJWTService(uuid.NewString())
	registerPartnerCampaignRoutes(mux, jwt, db)
	read := func(role string) []map[string]any {
		t.Helper()
		w := campaignCall(t, mux, jwt, role, "GET", partnerProductsPath, "", 200)
		var envelope map[string][]map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &envelope); err != nil || len(envelope) != 1 || envelope["products"] == nil {
			t.Fatalf("only the public products array should be returned: %v", err)
		}
		return envelope["products"]
	}
	for _, role := range []string{"", "super_admin"} {
		products := read(role)
		if len(products) != 2 {
			t.Fatalf("only ready and with-sku should be eligible, got %d products", len(products))
		}
		expected := map[string][4]string{"ready": {"چراغ", "home", "خانه", "niche-home"}, "with-sku": {"لوازم دیجیتال", "tech", "دیجیتال", "niche-digital"}}
		for _, p := range products {
			id, _ := p["id"].(string)
			want, found := expected[id]
			niches, nicheOK := p["nicheIds"].([]any)
			nicheTitles, nicheTitleOK := p["nicheTitles"].([]any)
			if !found || len(p) != 8 || p["title"] != want[0] || p["categorySlug"] != want[1] ||
				p["categoryTitle"] != want[2] || p["inStock"] != true || p["imageUrl"] != "/static/uploads/products/actual.webp" ||
				!nicheOK || len(niches) != 1 || niches[0] != want[3] || !nicheTitleOK || len(nicheTitles) != 1 || nicheTitles[0] == "" {
				t.Fatalf("unexpected product or private fields for %q", id)
			}
			delete(expected, id)
		}
	}
	for _, invalidCost := range []int64{0, -1, 9007199254740991} {
		if _, err := db.Exec(`UPDATE product_variants SET supplier_base_cost=$1 WHERE id='a'`, invalidCost); err != nil {
			t.Fatal(err)
		}
		exec(`UPDATE public_catalog_generations SET generation=generation+1`)
		if items := read(""); len(items) != 1 || items[0]["id"] != "ready" {
			t.Errorf("a stocked SKU with invalid pricing must not be advertised (case %d)", invalidCost)
		}
	}
	exec(`UPDATE product_variants SET supplier_base_cost=NULL WHERE id='a';
		UPDATE public_catalog_generations SET generation=generation+1`)
	if len(read("")) != 2 {
		t.Fatal("a null SKU cost inherits the validated parent cost")
	}
	exec(`UPDATE suppliers SET approval_status='suspended' WHERE id='private-id';
		UPDATE public_catalog_generations SET generation=generation+1`)
	if len(read("")) != 0 {
		t.Fatal("suspension must invalidate a cached anonymous feed")
	}
	exec(`UPDATE suppliers SET approval_status='approved' WHERE id='private-id';
		INSERT INTO products(id,title,is_featured) SELECT 'item-'||i,'آباژور',true FROM generate_series(1,46)i;
		UPDATE public_catalog_generations SET generation=generation+1`)
	items := read("")
	if len(items) != 12 || items[1]["categorySlug"] != "tech" {
		t.Fatal("bounded feed should surface each eligible category before repeating it")
	}
	exec(`UPDATE stores SET status='suspended' WHERE slug='central';
		UPDATE public_catalog_generations SET generation=generation+1`)
	if len(read("")) != 0 {
		t.Fatal("a missing active central storefront must never fall back to a seller tenant")
	}
}
