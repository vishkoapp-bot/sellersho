package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/testredis"
	"github.com/google/uuid"
)

type partnerJourneyFixture struct {
	db      *sql.DB
	mux     *http.ServeMux
	jwt     *auth.JWTService
	session string
}

func journeyDB(t *testing.T) partnerJourneyFixture {
	t.Helper()
	db := growthTestDB(t)
	// Individual tests never update business tables. The disposable fixtures
	// contain only the relationships used for attribution.
	if _, err := db.Exec(`
        CREATE TEMP TABLE users (LIKE public.users INCLUDING ALL);
        CREATE TEMP TABLE user_capabilities (LIKE public.user_capabilities INCLUDING ALL);
        CREATE TEMP TABLE stores (id text,owner_user_id uuid,owner_type text DEFAULT 'dropshipper',created_at timestamptz DEFAULT now());
        CREATE TEMP TABLE suppliers (id text,owner_user_id uuid);
        CREATE TEMP TABLE orders (id text,store_id text,payment_status text);
        CREATE TEMP TABLE order_payment_receipts (payment_id text,order_id text,funding_kind text,verified_at timestamptz DEFAULT now());
        CREATE TEMP TABLE payment_transactions (id text,order_id text,compensation_capture bool);
        CREATE TEMP TABLE pending_approvals (id text,entity_type text,requested_by text,status text,created_at timestamptz DEFAULT now(),reviewed_at timestamptz);`); err != nil {
		t.Fatal(err)
	}
	mux, jwt := growthRoutes(db)
	return partnerJourneyFixture{db: db, mux: mux, jwt: jwt, session: uuid.NewString()}
}

func (f partnerJourneyFixture) start(t *testing.T, role, bearer string) {
	t.Helper()
	for _, event := range []string{"landing_view", "signup_started"} {
		req := httptest.NewRequest("POST", eventPath, strings.NewReader(`{"sessionId":"`+f.session+`","page":"/join","role":"`+role+`","event":"`+event+`","utmSource":"instagram","device":"mobile"}`))
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		res := httptest.NewRecorder()
		f.mux.ServeHTTP(res, req)
		if res.Code != 200 {
			t.Fatalf("beginning campaign: %d", res.Code)
		}
	}
}

func (f partnerJourneyFixture) check(t *testing.T, role string, expected map[string]int) {
	t.Helper()
	w := campaignCall(t, f.mux, f.jwt, "super_admin", "GET", adminFunnelPath, "", 200)
	var data map[string][]struct {
		Event string
		Count int
	}
	if err := json.Unmarshal(w.Body.Bytes(), &data); err != nil {
		t.Fatal(err)
	}
	got := make(map[string]int)
	for _, stage := range data[role] {
		got[stage.Event] = stage.Count
	}
	for event, want := range expected {
		if n, ok := got[event]; !ok || n != want {
			t.Errorf("%s %s got %d, want %d", role, event, n, want)
		}
	}
}

func (f partnerJourneyFixture) exec(t *testing.T, query string, args ...any) {
	t.Helper()
	if _, err := f.db.Exec(query, args...); err != nil {
		t.Fatal(err)
	}
}

func TestPartnerOTPConfirmsSupplierWithoutCountingRelogin(t *testing.T) {
	f := journeyDB(t)
	redis := &repository.RedisClient{Client: testredis.Open(t, os.Getenv("SELLERSHO_TEST_REDIS_URL"), os.Getenv("SELLERSHO_TEST_REDIS_TOKEN"))}
	ctx := context.Background()
	otp := auth.NewOTPService(redis, "test")
	mobile := "09120000781"
	id := uuid.NewString()
	f.start(t, "supplier", "")
	f.exec(t, `INSERT INTO users(id,role,mobile,full_name) VALUES ($1,'supplier',$2,'fixture')`, id, mobile)
	f.exec(t, `INSERT INTO suppliers(id,owner_user_id) VALUES ('our-supplier',$1)`, id)
	f.exec(t, `INSERT INTO user_capabilities(user_id,capability,source_type,source_id)
        VALUES ($1,'supplier','supplier_registration','our-supplier')`, id)
	f.check(t, "supplier", map[string]int{"otp_verified": 0, "signup_completed": 0})
	metadata := `"partner":{"sessionId":"` + f.session + `","role":"supplier"}`
	send := func(want int) {
		t.Helper()
		req := httptest.NewRequest("POST", "/api/v1/auth/otp/send", strings.NewReader(`{"mobile":"`+mobile+`",`+metadata+`}`))
		w := httptest.NewRecorder()
		handleSendOTP(w, req, ctx, otp, observePartnerOTP(f.db))
		if w.Code != want {
			t.Fatalf("OTP send got %d, want %d", w.Code, want)
		}
	}
	send(200)
	send(429)
	var sent int
	if err := f.db.QueryRow(`SELECT count(*) FROM partner_campaign_events WHERE event='otp_requested' AND utm_source='instagram'`).Scan(&sent); err != nil || sent != 1 {
		t.Errorf("wanted one attributed OTP request, got %d err=%v", sent, err)
	}
	verify := func(code string, want int) {
		t.Helper()
		req := httptest.NewRequest("POST", "/api/v1/auth/otp/verify", strings.NewReader(`{"role":"supplier","mobile":"`+mobile+`","code":"`+code+`",`+metadata+`}`))
		w := httptest.NewRecorder()
		handleVerifyOTP(w, req, ctx, otp, repository.NewUserRepository(f.db), f.jwt, nil, repository.NewCapabilityRepository(f.db), nil, observePartnerOTP(f.db))
		if w.Code != want {
			t.Fatalf("OTP verify got %d, want %d", w.Code, want)
		}
	}
	code, err := redis.Client.Get(ctx, "otp:"+mobile).Result()
	if err != nil || code == "" {
		t.Fatal("no disposable OTP")
	}
	verify("wrong", 401)
	f.check(t, "supplier", map[string]int{"otp_verified": 0, "signup_completed": 0})
	verify(code, 200)
	verify(code, 401)
	f.check(t, "supplier", map[string]int{"otp_verified": 1, "signup_completed": 1, "first_product_submitted": 0})
	f.exec(t, `INSERT INTO pending_approvals(id,requested_by,entity_type,status,reviewed_at) VALUES
        ('other','other-supplier','proposed_product','approved',now()),('edit','our-supplier','product_gallery_update','approved',now()),
        ('proposal','our-supplier','proposed_product','pending',NULL)`)
	f.check(t, "supplier", map[string]int{"first_product_submitted": 1, "first_product_approved": 0})
	f.exec(t, `UPDATE pending_approvals SET status='approved',reviewed_at=now() WHERE id='proposal'`)
	f.check(t, "supplier", map[string]int{"first_product_submitted": 1, "first_product_approved": 1})
	f.session = uuid.NewString()
	f.start(t, "supplier", "")
	metadata = `"partner":{"sessionId":"` + f.session + `","role":"supplier"}`
	if err := redis.Client.Set(ctx, "otp:"+mobile, code, time.Minute).Err(); err != nil {
		t.Fatal(err)
	}
	verify(code, 200)
	f.check(t, "supplier", map[string]int{"otp_verified": 2, "signup_completed": 1, "first_product_approved": 1})
	var disclosed int
	if err := f.db.QueryRow(`SELECT count(*) FROM partner_campaign_events AS e WHERE strpos(row_to_json(e)::text,$1)>0 OR strpos(row_to_json(e)::text,$2)>0`, mobile, id).Scan(&disclosed); err != nil || disclosed != 0 {
		t.Fatal("event contained a phone number or user ID")
	}
}

func TestPartnerFunnelRequiresAccountRegistrationAndRealPayment(t *testing.T) {
	f := journeyDB(t)
	owner := uuid.NewString()
	f.exec(t, `INSERT INTO users(id,mobile,role,full_name) VALUES ($1,'09120000782','customer','fixture')`, owner)
	token, err := f.jwt.GenerateToken(owner, "", "", "customer", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	f.start(t, "seller", token)
	f.check(t, "seller", map[string]int{"store_created": 0, "first_order_paid": 0, "otp_verified": 0})
	f.exec(t, `INSERT INTO user_capabilities(user_id,capability,source_type,source_id) VALUES ($1,'seller','store_ownership','our-shop')`, owner)
	f.exec(t, `INSERT INTO stores(id,owner_user_id) VALUES ('our-shop',$1),('second-shop',$1),('other-shop',gen_random_uuid())`, owner)
	f.exec(t, `INSERT INTO orders VALUES ('one','our-shop','paid'),('two','second-shop','paid'),('other','other-shop','paid');
        INSERT INTO payment_transactions VALUES ('p1','one',false),('p2','two',true),('p3','other',false);
        INSERT INTO order_payment_receipts(payment_id,order_id,funding_kind) VALUES ('p1','one','simulated'),('p2','two','gateway'),('p3','other','gateway')`)
	f.check(t, "seller", map[string]int{"store_created": 1, "first_product_added": 0, "first_order_paid": 0, "otp_verified": 0})
	f.exec(t, `UPDATE partner_campaign_attributions SET first_product_added_at=now() WHERE user_id=$1`, owner)
	f.exec(t, `UPDATE order_payment_receipts SET funding_kind='gateway' WHERE payment_id='p1'`)
	f.check(t, "seller", map[string]int{"store_created": 1, "first_product_added": 1, "first_order_paid": 1})
	const share = "/api/v1/seller/partner-campaign/shared-store"
	campaignCall(t, f.mux, f.jwt, "", "POST", share, "", 401)
	campaignCall(t, f.mux, f.jwt, "supplier", "POST", share, "", 403)
	shareAsOwner := func(want int) {
		t.Helper()
		bearer, err := f.jwt.GenerateToken(owner, "", "", "seller", time.Minute)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest("POST", share, nil)
		req.Header.Set("Authorization", "Bearer "+bearer)
		w := httptest.NewRecorder()
		f.mux.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("sharing store got %d, want %d", w.Code, want)
		}
	}
	shareAsOwner(200)
	f.check(t, "seller", map[string]int{"first_store_buyable": 0, "first_store_link_shared": 0})
	f.exec(t, `ALTER TABLE stores ADD COLUMN status text NOT NULL DEFAULT 'active';
		ALTER TABLE suppliers ADD COLUMN approval_status text NOT NULL DEFAULT 'approved';
		CREATE TEMP TABLE store_products (store_id text, product_id text);
		CREATE TEMP TABLE products (id text, title text, stock bigint, supplier_base_cost bigint, supplier_id text, is_active bool, product_type text);
		CREATE TEMP TABLE product_variants (id text, product_id text, stock bigint, variant_name text, attributes jsonb);
		CREATE TEMP TABLE store_variant_visibility (store_id text, product_id text, variant_id text, is_visible bool,
			updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(store_id, product_id, variant_id));
		INSERT INTO store_products VALUES ('our-shop','fixture-item');
		INSERT INTO products VALUES ('fixture-item','fixture item',0,1000,NULL,true,'variable');
		INSERT INTO product_variants VALUES ('fixture-model','fixture-item',0,'مدل سبز','{}');
		INSERT INTO store_variant_visibility (store_id, product_id, variant_id, is_visible) VALUES ('our-shop','fixture-item','fixture-model',false);`)
	storeRepo := repository.NewStoreRepository(f.db)
	visibility := func(visible bool) {
		t.Helper()
		if err := storeRepo.SetStoreVariantVisibility(context.Background(), "our-shop", "fixture-item", "fixture-model", visible); err != nil {
			t.Fatal(err)
		}
	}
	visibility(true)
	f.check(t, "seller", map[string]int{"first_store_buyable": 0})
	visibility(false)
	f.exec(t, `UPDATE product_variants SET stock=2 WHERE id='fixture-model'`)
	f.check(t, "seller", map[string]int{"first_store_buyable": 0})
	visibility(true)
	f.check(t, "seller", map[string]int{"first_store_buyable": 1})
	shareAsOwner(200)
	shareAsOwner(200)
	f.check(t, "seller", map[string]int{"first_store_buyable": 1, "first_store_link_shared": 1})
	f.session = uuid.NewString()
	f.start(t, "seller", token)
	f.check(t, "seller", map[string]int{"store_created": 1, "first_product_added": 1, "first_order_paid": 1})
}

func TestPartnerFirstProductSurvivesChangesToTheStore(t *testing.T) {
	shop := prepareMembership(t)
	shop.db.SetMaxOpenConns(1)
	mux, jwt := growthRoutes(shop.db)
	f := partnerJourneyFixture{db: shop.db, mux: mux, jwt: jwt, session: uuid.NewString()}
	f.exec(t, `CREATE TEMP TABLE partner_campaign_events (LIKE public.partner_campaign_events INCLUDING ALL);
	CREATE TEMP TABLE partner_campaign_attributions (LIKE public.partner_campaign_attributions INCLUDING ALL)`)
	token, err := jwt.GenerateToken(shop.owner, "", "", "customer", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	f.start(t, "seller", token)
	f.exec(t, `INSERT INTO user_capabilities(user_id,capability,source_type,source_id) VALUES($1,'seller','store_ownership',$2)`, shop.owner, shop.first)
	product := shop.first + "-campaign"
	f.exec(t, `INSERT INTO products(id,title,slug,original_price,supplier_base_cost,platform_margin) VALUES($1,$1,$1,1200,1000,10)`, product)
	t.Cleanup(func() {
		if _, err := shop.db.Exec(`DELETE FROM store_products WHERE product_id=$1`, product); err != nil {
			t.Error(err)
		}
		if _, err := shop.db.Exec(`DELETE FROM products WHERE id=$1`, product); err != nil {
			t.Error(err)
		}
	})
	ctx := context.Background()
	if err := shop.repo.SaveStoreProducts(ctx, shop.other, shop.first, []string{product}); err == nil {
		t.Fatal("foreign store write succeeded")
	}
	if err := shop.repo.SaveStoreProducts(ctx, shop.owner, shop.first, []string{"missing-product"}); err == nil {
		t.Fatal("invalid product was accepted")
	}
	// Inspect the exact committed session, independently of sales tables
	// that legacy shipping fixtures rebuild with text IDs instead of UUIDs.
	firstListing := func() sql.NullTime {
		t.Helper()
		var stamp sql.NullTime
		if err := shop.db.QueryRow(`SELECT first_product_added_at FROM partner_campaign_attributions
			WHERE user_id=$1 AND session_hash=$2 AND role='seller' AND campaign_id=1`,
			shop.owner, partnerSessionHash(f.session)).Scan(&stamp); err != nil {
			t.Fatal(err)
		}
		return stamp
	}
	if firstListing().Valid {
		t.Fatal("rejected listing recorded a milestone")
	}
	var first sql.NullTime
	for _, ids := range [][]string{{product}, {}, {product}, {}} {
		if err := shop.repo.SaveStoreProducts(ctx, shop.owner, shop.first, ids); err != nil {
			t.Fatal(err)
		}
		stamp := firstListing()
		if !stamp.Valid || first.Valid && !first.Time.Equal(stamp.Time) {
			t.Fatal("first listing timestamp missing or replaced")
		}
		first = stamp
	}
}
