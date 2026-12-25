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
	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

func TestVerifiedStoreReviewContent(t *testing.T) {
	for _, text := range []string{"بسته‌بندی تمیز بود و سفارش سر وقت رسید.", "از رنگ کالا و اندازهٔ آن راضی بودم.", "فقط ۲ روز طول کشید.", "خوب بود\nباز هم می‌خرم."} {
		if !reviewTextValid(text, 5, 1000) {
			t.Errorf("rejected plain review %q", text)
		}
	}
	for _, text := range []string{
		"کم", "0123456789", "لینک https://example.test", "مثال.ایران", "وب‌سایت example . ir",
		"بدون پروتکل site.example/path", "example[dot]com", "شماره ۰۹۱۲-۱۲۳-۴۵۶۷",
		"اینجا <script>test</script>", "آزمون Alert('test')", "تست جاوا javascript:foo",
		"موضوع const a = 1", "SQL DROP TABLE example", "متن \u202e مخفی", "خووووووووب",
		"خالی خالی خالی خالی", "!!!....", strings.Repeat("ب", 1001),
	} {
		if reviewTextValid(text, 5, 1000) {
			t.Errorf("accepted unsafe or spam input %q", text)
		}
	}
	if reviewFingerprint("  كيف  خوش‌رنگ!  ") != reviewFingerprint("کیف خوش رنگ") {
		t.Error("punctuation, spacing and Arabic codepoints must not defeat deduplication")
	}
	for _, name := range []string{"", legacyProfileName, "۰۹۱۲۰۰۰۰۰۰۰", "نام 989120000000", "<b>test</b>", "user@example.test", "https://example.test"} {
		if publicReviewName(name) != "خریدار" {
			t.Errorf("unsafe public name preserved %q", name)
		}
	}
	if publicReviewName("  فاطمه   قاسمی ") != "فاطمه قاسمی" {
		t.Error("account name not preserved")
	}
}

func TestVerifiedStoreReviewTransitions(t *testing.T) {
	for _, tc := range []struct {
		from, to      string
		seller, admin bool
	}{
		{"pending", "published", true, true}, {"pending", "rejected", true, true},
		{"published", "hidden", false, true}, {"published", "dismissed", false, true},
		{"published", "rejected", false, false}, {"rejected", "published", false, true},
		{"hidden", "published", false, true}, {"hidden", "deleted", false, true},
		{"deleted", "published", false, false}, {"published", "pending", false, false},
		{"published", "deleted", false, true}, {"pending", "arbitrary", false, false},
	} {
		if reviewTransitionAllowed(tc.from, tc.to, false) != tc.seller || reviewTransitionAllowed(tc.from, tc.to, true) != tc.admin {
			t.Errorf("wrong permissions %s -> %s", tc.from, tc.to)
		}
	}
}

type reviewTestClient struct {
	t   *testing.T
	jwt *auth.JWTService
	mux *http.ServeMux
}

func newReviewTestClient(t *testing.T, db *sql.DB) reviewTestClient {
	t.Helper()
	jwt := auth.NewJWTService(uuid.NewString())
	mux := http.NewServeMux()
	registerStoreReviewRoutes(mux, jwt, db)
	mux.HandleFunc("/api/v1/reviews", func(w http.ResponseWriter, r *http.Request) { handleT01Reviews(w, r, db) })
	mux.HandleFunc("/api/v1/customer/reviews", RequireRoles(jwt, "customer")(func(w http.ResponseWriter, r *http.Request) { handleT01CustomerReviews(w, r, db) }))
	mux.HandleFunc("/api/v1/admin/reviews", RequireRoles(jwt, "admin")(func(w http.ResponseWriter, r *http.Request) { handleAdminReviewList(w, r, db) }))
	mux.HandleFunc("/api/v1/admin/reviews/{id}", RequireRoles(jwt, "admin")(func(w http.ResponseWriter, r *http.Request) { handleT01AdminReviewByID(w, r, db, r.PathValue("id")) }))
	return reviewTestClient{t, jwt, mux}
}

func (c reviewTestClient) do(role, user, method, path, body string, want int) string {
	c.t.Helper()
	req := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(body))
	if role != "" {
		token, err := c.jwt.GenerateToken(user, "", "", role, time.Minute)
		if err != nil {
			c.t.Fatal(err)
		}
		req.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	c.mux.ServeHTTP(w, req)
	if w.Code != want {
		c.t.Fatalf("%s %s as %s got %d (%s), want %d", method, path, role, w.Code, w.Body.String(), want)
	}
	return w.Body.String()
}

func TestVerifiedStoreReviewRolesAndValidation(t *testing.T) {
	client := newReviewTestClient(t, testdb.NoConnections(t))
	id := uuid.NewString()
	client.do("", "", "POST", "/customer/reviews", "{}", 401)
	client.do("seller", id, "POST", "/customer/reviews", "{}", 403)
	client.do("customer", id, "PATCH", "/seller/reviews/example", "{}", 403)
	client.do("seller", id, "PATCH", "/admin/reviews/example", "{}", 403)
	client.do("customer", id, "PATCH", "/admin/review-blocks", "{}", 403)
	client.do("seller", id, "POST", "/customer/reviews/example/report", "{}", 403)
	client.do("seller", id, "GET", "/seller/reviews?storeId=one&status=reported", "", 403)
	client.do("seller", id, "PATCH", "/seller/reviews/example?storeId=one", `{"status":"hidden"}`, 400)
	client.do("seller", id, "PATCH", "/seller/reviews/example?storeId=one", `{"status":"rejected","reason":" "}`, 400)
	client.do("customer", id, "POST", "/customer/reviews", `{"productId":"one","rating":5,"comment":"بدون سفارش"}`, 400)
	client.do("customer", id, "POST", "/customer/reviews", `{"name":"ساختگی","rating":5}`, 400)
	client.do("customer", id, "POST", "/customer/reviews", `{} {}`, 400)
	client.do("customer", id, "POST", "/customer/reviews", `{"comment":"`+strings.Repeat("X", 8192)+`"}`, 400)
	client.do("", "", "POST", "/store-reviews", "", 405)
	client.do("", "", "GET", "/store-reviews", "", 400)
}

// Exercise both historical table shapes in a private schema, never mutate
// seeded accounts or orders and never read the application's database config.
func verifiedReviewTestDB(t *testing.T, legacy bool) *sql.DB {
	t.Helper()
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	schema := pq.QuoteIdentifier("review_test_" + strings.ReplaceAll(uuid.NewString(), "-", ""))
	if _, err := db.Exec("CREATE SCHEMA " + schema + "; SET search_path TO " + schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := db.Exec("DROP SCHEMA " + schema + " CASCADE"); err != nil {
			t.Error(err)
		}
	})
	shape := `UNIQUE (product_id,user_id)`
	if legacy {
		shape = `order_id varchar(50) REFERENCES orders(id), order_item_id uuid UNIQUE REFERENCES order_items(id),
            customer_id uuid REFERENCES users(id),customer_display_name varchar(100) NOT NULL DEFAULT '',
            body text NOT NULL DEFAULT '',moderated_by varchar(100),moderated_at timestamptz,moderation_reason text,
            updated_at timestamptz NOT NULL DEFAULT NOW(),
            CONSTRAINT product_reviews_product_user_unique UNIQUE (product_id,user_id),
            CONSTRAINT product_reviews_status_check CHECK (status IN ('published','hidden','deleted'))`
	}
	_, err = db.Exec(`CREATE TABLE users(id uuid PRIMARY KEY, full_name text, is_active bool DEFAULT true);
        CREATE TABLE stores(id varchar(50) PRIMARY KEY,name text,status text DEFAULT 'active',owner_type text DEFAULT 'dropshipper',owner_user_id uuid);
        CREATE TABLE orders(id varchar(50) PRIMARY KEY,store_id text,customer_user_id uuid,status text,payment_status text DEFAULT 'paid',payable_amount bigint DEFAULT 1000);
        CREATE TABLE order_items(id uuid PRIMARY KEY,order_id text,product_id text,quantity int DEFAULT 1);
        CREATE TABLE customer_returns(id uuid PRIMARY KEY,order_id text,status text);
        CREATE TABLE return_items(return_id uuid,order_item_id text,qty int);
        CREATE TABLE order_refund_obligations(id text PRIMARY KEY,order_id text,amount_toman bigint,purpose text,status text);
        CREATE TABLE order_refund_events(obligation_id text,event_no bigint,status text);
        CREATE TABLE products(id varchar(50) PRIMARY KEY,title text,rating numeric(3,2) DEFAULT 0,reviews_count int DEFAULT 0);
        CREATE TABLE product_reviews(id varchar(50) PRIMARY KEY,product_id text,user_id text NOT NULL,rating int NOT NULL,
            comment text NOT NULL DEFAULT '',status text DEFAULT 'published',created_at timestamptz DEFAULT NOW(),` + shape + `);
        INSERT INTO products(id,title) VALUES ('p','کتاب'),('q','کیف');
        INSERT INTO product_reviews(id,product_id,user_id,rating,comment) VALUES ('old','p','old-account',3,'دیدگاه قدیمی');`)
	if err != nil {
		t.Fatal(err)
	}
	for _, direction := range []string{"up", "down", "up"} {
		script, err := os.ReadFile("../../migrations/202612180002_verified_store_reviews." + direction + ".sql")
		if err != nil {
			t.Fatal(err)
		}
		if _, err = db.Exec(string(script)); err != nil {
			t.Fatalf("migration %s: %v", direction, err)
		}
	}
	return db
}

func TestVerifiedStoreReviewLifecycle(t *testing.T) {
	t.Run("order-linked schema", func(t *testing.T) { verifiedReviewLifecycle(t, true) })
	t.Run("product-user schema", func(t *testing.T) { verifiedReviewLifecycle(t, false) })
}

func verifiedReviewLifecycle(t *testing.T, legacy bool) {
	db := verifiedReviewTestDB(t, legacy)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	buyer, other, seller, outsider, admin := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	first, second, third := uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec(`INSERT INTO users (id,full_name) VALUES ($1,'مریم زمانی'),($2,'خریدار دوم'),($3,'فروشنده'),($4,'مالک دوم'),($5,'مدیر')`,
		buyer, other, seller, outsider, admin)
	exec(`INSERT INTO stores(id,name,owner_user_id) VALUES ('one','اول',$1),('two','دوم',$2)`, seller, outsider)
	exec(`INSERT INTO orders VALUES ('a','one',$1,'shipped'),('b','two',$1,'delivered_confirmed'),('c','one',$1,'delivered_confirmed')`, buyer)
	exec(`INSERT INTO order_items VALUES ($1,'a','p'),($2,'b','p'),($3,'c','q')`, first, second, third)
	client := newReviewTestClient(t, db)
	hasEligibleLine := func(want bool) {
		t.Helper()
		raw := client.do("customer", buyer, "GET", "/customer/reviews?storeId=one", "", 200)
		var result struct {
			Items []string `json:"eligibleOrderItemIds"`
		}
		if err := json.Unmarshal([]byte(raw), &result); err != nil {
			t.Fatal(err)
		}
		found := false
		for _, line := range result.Items {
			if line == second {
				t.Fatal("other store purchase exposed")
			}
			if line == first {
				found = true
			}
		}
		if found != want {
			t.Fatalf("expected line eligibility %v, got %s", want, raw)
		}
	}
	// The previous binary omits purchase fields and status. An in-flight
	// request must still insert on either schema, but can never go public.
	exec(`INSERT INTO product_reviews (id,product_id,user_id,rating,comment) VALUES ('old-request','p','previous-binary',5,'نظر بدون مدرک خرید')`)
	var oldStatus string
	if err := db.QueryRow(`SELECT status FROM product_reviews WHERE id='old-request' AND verified_at IS NULL AND store_id IS NULL`).Scan(&oldStatus); err != nil || oldStatus != "pending" {
		t.Fatalf("previous binary insert escaped quarantine %v, %q", err, oldStatus)
	}
	if _, err := db.Exec(`UPDATE product_reviews SET status='published' WHERE id='old-request'`); err == nil {
		t.Fatal("previous binary insert could be published")
	}
	client.do("admin", admin, "PATCH", "/admin/reviews/old-request", `{"status":"published"}`, 409)
	send := func(user, order, store, item, product, body string, want int) string {
		t.Helper()
		payload, _ := json.Marshal(submitReviewRequest{ProductID: product, StoreID: store, OrderID: order, OrderItemID: item, Rating: 5, Comment: body})
		response := client.do("customer", user, "POST", "/customer/reviews", string(payload), want)
		if want != 201 {
			return ""
		}
		var created struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal([]byte(response), &created); err != nil || created.ID == "" {
			t.Fatal(response)
		}
		return created.ID
	}
	public := func(store string, count int) {
		t.Helper()
		raw := client.do("", "", "GET", "/store-reviews?storeId="+store, "", 200)
		var page struct {
			Items []publicStoreReview `json:"items"`
			Total int                 `json:"total"`
		}
		if err := json.Unmarshal([]byte(raw), &page); err != nil || page.Total != count || len(page.Items) != count {
			t.Fatalf("unexpected store page %s", raw)
		}
		if strings.Contains(raw, buyer) || strings.Contains(raw, first) || strings.Contains(raw, "دیدگاه قدیمی") || strings.Contains(raw, "report") {
			t.Fatalf("private or unverified data in public output %s", raw)
		}
		if count > 0 && (!page.Items[0].Verified || page.Items[0].DisplayName != "مریم زمانی") {
			t.Fatalf("unexpected public identity %s", raw)
		}
	}
	const comment = "بسته‌بندی تمیز بود"
	public("one", 0)
	send(buyer, "a", "one", first, "p", comment, 403)
	exec(`UPDATE orders SET status='cancelled' WHERE id='a'`)
	send(buyer, "a", "one", first, "p", comment, 403)
	exec(`UPDATE orders SET status='delivered_unconfirmed' WHERE id='a'`)
	send(buyer, "a", "one", first, "p", comment, 403)
	exec(`UPDATE orders SET status='delivered_confirmed' WHERE id='a'`)
	for _, status := range []string{"pending", "failed", "cancelled", "refund_pending", "refunded"} {
		exec(`UPDATE orders SET payment_status=$1 WHERE id='a'`, status)
		send(buyer, "a", "one", first, "p", comment, 403)
	}
	exec(`UPDATE orders SET payment_status='paid' WHERE id='a'`)
	returnID := uuid.NewString()
	exec(`INSERT INTO customer_returns VALUES ($1,'a','received')`, returnID)
	exec(`INSERT INTO return_items VALUES ($1,$2,1)`, returnID, first)
	send(buyer, "a", "one", first, "p", comment, 403)
	exec(`UPDATE customer_returns SET status='refunded'`)
	send(buyer, "a", "one", first, "p", comment, 403)
	hasEligibleLine(false)
	exec(`UPDATE order_items SET quantity=2 WHERE id=$1`, first)
	exec(`INSERT INTO order_refund_obligations VALUES ('a1','a',1000,'admin_refund','pending')`)
	exec(`INSERT INTO order_refund_events VALUES ('a1',1,'succeeded')`)
	send(buyer, "a", "one", first, "p", comment, 403)
	// A duplicate charge was returned, but the original paid line still
	// has one retained unit. Neither reversal invalidates that purchase.
	exec(`UPDATE order_refund_obligations SET purpose='duplicate_payment' WHERE id='a1'`)
	hasEligibleLine(true)
	send(other, "a", "one", first, "p", comment, 403)
	send(buyer, "a", "two", first, "p", comment, 403)
	send(buyer, "a", "one", first, "q", comment, 403)
	send(buyer, "a", "one", third, "p", comment, 403)
	exec(`UPDATE stores SET owner_user_id=$1 WHERE id='one'`, buyer)
	send(buyer, "a", "one", first, "p", comment, 403)
	exec(`UPDATE stores SET owner_user_id=$1 WHERE id='one'`, seller)
	id := send(buyer, "a", "one", first, "p", comment, 201)
	checkLegacy := func(want bool) {
		t.Helper()
		raw := client.do("", "", "GET", "/reviews?productId=p", "", 200)
		if strings.Contains(raw, id) != want || !strings.Contains(raw, "دیدگاه قدیمی") || strings.Contains(raw, buyer) {
			t.Fatalf("legacy visibility %v: %s", want, raw)
		}
		foreign := client.do("", "", "GET", "/reviews?productId=p&storeId=two", "", 200)
		if strings.Contains(foreign, id) || strings.Contains(foreign, "دیدگاه قدیمی") {
			t.Fatal("foreign or unattributed legacy review exposed for a store")
		}
		repo := repository.NewCatalogRepository(db)
		rows, total, _, err := repo.GetPublishedReviewPageForStore(context.Background(), "p", "one", 10, 0)
		if err != nil || (total == 1) != want || len(rows) != total || (want && rows[0].ID != id) {
			t.Fatalf("product review page visibility %v: %v, %v, %v", want, rows, total, err)
		}
	}
	checkLegacy(false)
	public("one", 0)
	send(buyer, "a", "one", first, "p", "نظر دوم برای همان کالا", 409)
	send(buyer, "c", "one", third, "q", "بسته بندی تمیز بود!", 409)
	id2 := send(buyer, "b", "two", second, "p", comment, 201)
	if _, err := db.Exec(`UPDATE product_reviews SET store_id='two' WHERE id=$1`, id); err == nil {
		t.Fatal("purchase evidence was editable")
	}
	if _, err := db.Exec(`INSERT INTO product_reviews(id,user_id,product_id,rating,status) VALUES ('bad','fake','p',5,'published')`); err == nil {
		t.Fatal("unverified insert succeeded")
	}
	queue := client.do("seller", seller, "GET", "/seller/reviews?storeId=one", "", 200)
	if !strings.Contains(queue, id) || strings.Contains(queue, id2) || strings.Contains(queue, buyer) {
		t.Fatalf("bad seller queue %s", queue)
	}
	queue = client.do("seller", outsider, "GET", "/seller/reviews?storeId=one", "", 200)
	if strings.Contains(queue, id) {
		t.Fatal("foreign seller read a private review")
	}
	patch := func(user, store, review, status string, want int) {
		t.Helper()
		client.do("seller", user, "PATCH", "/seller/reviews/"+review+"?storeId="+store, `{"status":"`+status+`","reason":"بررسی محتوای نظر"}`, want)
	}
	patch(outsider, "two", id, "published", 404)
	patch(outsider, "one", id, "published", 404)
	exec(`UPDATE return_items SET qty=2`)
	patch(seller, "one", id, "published", 409)
	exec(`UPDATE return_items SET qty=1`)
	patch(seller, "one", id, "published", 200)
	patch(seller, "one", id, "rejected", 409)
	public("one", 1)
	public("two", 0)
	checkLegacy(true)
	exec(`UPDATE return_items SET qty=2`)
	public("one", 0)
	checkLegacy(false)
	exec(`UPDATE return_items SET qty=1`)
	exec(`INSERT INTO order_refund_obligations VALUES ('a2','a',600,'customer_return','succeeded'),('a3','a',400,'admin_refund','pending')`)
	public("one", 1)
	exec(`INSERT INTO order_refund_events VALUES ('a3',2,'succeeded')`)
	public("one", 0)
	checkLegacy(false)
	exec(`DELETE FROM order_refund_events WHERE obligation_id='a3'`)
	public("one", 1)
	productFeed := client.do("", "", "GET", "/store-reviews?storeId=one&productId=q", "", 200)
	if strings.Contains(productFeed, id) {
		t.Fatal("unrelated product exposed in feed")
	}
	var n int
	var average float64
	if err := db.QueryRow(`SELECT reviews_count,rating FROM products WHERE id='p'`).Scan(&n, &average); err != nil || n != 2 || average != 4 {
		t.Fatalf("published aggregate %v, %d %v", err, n, average)
	}
	patch(outsider, "two", id2, "rejected", 200)
	own := client.do("customer", buyer, "GET", "/customer/reviews?storeId=two", "", 200)
	if !strings.Contains(own, "بررسی محتوای نظر") || strings.Contains(own, id) {
		t.Fatal("rejection reason or buyer store scope missing")
	}
	report := func(user string, want int) {
		t.Helper()
		client.do("customer", user, "POST", "/customer/reviews/"+id+"/report", `{"storeId":"one","reason":"محتوای نامناسب"}`, want)
	}
	report(buyer, 404)
	report(other, 201)
	report(other, 409)
	queue = client.do("admin", admin, "GET", "/admin/reviews?status=reported", "", 200)
	if !strings.Contains(queue, "محتوای نامناسب") || strings.Contains(queue, id2) {
		t.Fatalf("report not found %s", queue)
	}
	queue = client.do("seller", seller, "GET", "/seller/reviews?storeId=one", "", 200)
	if strings.Contains(queue, "محتوای نامناسب") || strings.Contains(queue, "reportCount") {
		t.Fatal("private reports disclosed to seller")
	}
	moderate := func(status string, want int) {
		t.Helper()
		client.do("admin", admin, "PATCH", "/admin/reviews/"+id, `{"status":"`+status+`"}`, want)
	}
	moderate("dismissed", 200)
	public("one", 1)
	block := func(value string) {
		t.Helper()
		client.do("admin", admin, "PATCH", "/admin/review-blocks", `{"reviewId":"`+id+`","blocked":`+value+`,"reason":"تکرار هرزنامه"}`, 200)
	}
	block("true")
	send(buyer, "c", "one", third, "q", "سفارش به موقع رسید", 403)
	public("one", 0)
	checkLegacy(false)
	moderate("published", 409)
	public("one", 0)
	block("false")
	public("one", 0)
	moderate("published", 200)
	public("one", 1)
	moderate("hidden", 200)
	checkLegacy(false)
	moderate("published", 200)
	moderate("deleted", 200)
	moderate("published", 409)
	public("one", 0)
	checkLegacy(false)
	if err := db.QueryRow(`SELECT reviews_count,rating FROM products WHERE id='p'`).Scan(&n, &average); err != nil || n != 1 || average != 3 {
		t.Fatalf("deleted aggregate %v, %d %v", err, n, average)
	}
	// Rejected and deleted posts still count against the account limit.
	// Central orders require the same evidence, with admin publication.
	exec(`INSERT INTO stores(id,name,owner_type) VALUES ('central','مرکزی','central')`)
	exec(`INSERT INTO orders VALUES ('central-order','central',$1,'delivered_confirmed')`, buyer)
	for i, product := range []string{"book", "shirt", "coat", "chair"} {
		item := uuid.NewString()
		exec(`INSERT INTO products(id,title) VALUES ($1::text,$1::text)`, product)
		exec(`INSERT INTO order_items VALUES ($1,'central-order',$2)`, item, product)
		want := http.StatusCreated
		if i == 3 {
			want = http.StatusTooManyRequests
		}
		review := send(buyer, "central-order", "central", item, product, "خرید خوب و رضایت‌بخش "+product, want)
		if i == 0 {
			public("central", 0)
			patch(seller, "central", review, "published", 404)
			client.do("admin", admin, "PATCH", "/admin/reviews/"+review, `{"status":"published"}`, 200)
			public("central", 1)
		}
	}
}
