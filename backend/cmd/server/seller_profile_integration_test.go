package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/customdomain"
	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

type membershipDNS struct{ host, proof, ip string }

func (f membershipDNS) LookupTXT(_ context.Context, name string) ([]string, error) {
	if name != "_sellersho-verification."+f.host {
		return nil, errors.New("unknown name")
	}
	return []string{f.proof}, nil
}
func (f membershipDNS) LookupIPAddr(_ context.Context, name string) ([]net.IPAddr, error) {
	if name != f.host && name != "edge.example.com" {
		return nil, errors.New("unknown name")
	}
	return []net.IPAddr{{IP: net.ParseIP(f.ip)}}, nil
}

func TestSellerProfilePlanEditorAndPublishedOffers(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	// Never change global plan prices even in an integration suite shared by other packages.
	db.SetMaxOpenConns(1)
	if _, err = db.Exec("CREATE TEMP TABLE subscription_plans AS TABLE public.subscription_plans; CREATE TEMP TABLE audit_logs (LIKE public.audit_logs INCLUDING ALL)"); err != nil {
		t.Fatal(err)
	}
	read := func() []t01SubscriptionPlan {
		t.Helper()
		w := httptest.NewRecorder()
		handleT01PublicPlans(w, httptest.NewRequest("GET", "/", nil), db)
		var rows []t01SubscriptionPlan
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &rows) != nil || len(rows) != 5 {
			t.Fatalf("offers %d len %d", w.Code, len(rows))
		}
		return rows
	}
	plans := read()
	for i, id := range []string{"base", "bronze", "silver", "gold", "platinum"} {
		p := plans[i]
		if p.ID != id || p.Price != []int64{0, 199000, 499000, 975000, 14900000}[i] || p.ProductLimit != []int{100, 200, 400, 1000, 0}[i] || p.NicheLimit != []int{4, 6, 10, 15, 0}[i] || p.AllowedCustomDomains != []int{0, 1, 1, 2, 10}[i] || p.MaxStores != []int{1, 1, 2, 3, 10}[i] || p.BillingPeriod != []string{"free", "month", "month", "month", "year"}[i] {
			t.Fatalf("wrong plan %s", id)
		}
	}
	who := uuid.NewString()
	put := func(role string, body any, want int) {
		t.Helper()
		data, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("PUT", "/", strings.NewReader(string(data)))
		r = r.WithContext(context.WithValue(r.Context(), userClaimsKey, &auth.UserClaims{UserID: who, Role: role}))
		w := httptest.NewRecorder()
		handleT01AdminPlans(w, r, db)
		if w.Code != want {
			t.Fatalf("update status %d want %d", w.Code, want)
		}
	}
	p := planUpdate{ID: "bronze", ProductLimit: 220, NicheLimit: 7, Stores: 1, Domains: 1, Price: 200000, UpdatedAt: plans[1].UpdatedAt}
	put("seller", p, 403)
	put("admin", map[string]any{"id": "base", "updatedAt": plans[0].UpdatedAt, "productLimit": 80, "nicheLimit": 3, "maxStores": 1}, 400)
	invalid := p
	invalid.ProductLimit = 999
	put("admin", invalid, 400)
	put("admin", p, 200)
	put("admin", p, 409)
	if changed := read()[1]; changed.Price != 200000 || changed.ProductLimit != 220 || changed.NicheLimit != 7 {
		t.Fatalf("stale public plan %+v", changed)
	}
	var n int
	if err = db.QueryRow("SELECT count(*) FROM audit_logs WHERE operator=$1 AND action='seller_plan_update'", who).Scan(&n); err != nil || n != 1 {
		t.Fatalf("audit count %d %v", n, err)
	}
}

func TestSellerDomainDestination(t *testing.T) {
	ctx := context.Background()
	for _, input := range []string{"", "localhost", "127.0.0.1", "10.0.0.10", "::1", "https://example.com/", "foo.internal", "edge.example.com/path", "example.com:1234", "user@edge.example.com"} {
		if publicDomainDestination(input) != "" {
			t.Errorf("not a public domain %q", input)
		}
	}
	if v4, v6 := sellerDomainIPs(ctx, membershipDNS{ip: "::1"}, "edge.example.com"); v4 != "" || v6 != "" {
		t.Fatal("local target returned")
	}
	if v4, v6 := sellerDomainIPs(ctx, membershipDNS{ip: "203.0.113.8"}, "edge.example.com"); v4 != "203.0.113.8" || v6 != "" {
		t.Fatal("bad DNS destination")
	}
	if v4, v6 := sellerDomainIPs(ctx, membershipDNS{}, "2001:db8::1"); v4 != "" || v6 != "2001:db8::1" {
		t.Fatal("bad IPv6 destination")
	}
}

type membershipTest struct {
	db                          *sql.DB
	repo                        *repository.StoreRepository
	owner, other, first, second string
}

func prepareMembership(t *testing.T) membershipTest {
	t.Helper()
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	owner, other := uuid.NewString(), uuid.NewString()
	first, second := "ma-"+owner[:10], "mb-"+owner[:10]
	t.Cleanup(func() {
		for _, q := range []struct {
			sql    string
			params []any
		}{
			{"DELETE FROM audit_logs WHERE operator IN ($1,$2)", []any{owner, other}},
			{"DELETE FROM pending_approvals WHERE target_id IN ($1,$2)", []any{first, second}},
			{"DELETE FROM store_domains WHERE store_id IN ($1,$2)", []any{first, second}},
			{"DELETE FROM store_products WHERE store_id IN ($1,$2)", []any{first, second}},
			{"DELETE FROM stores WHERE id IN ($1,$2)", []any{first, second}},
			{"DELETE FROM seller_profiles WHERE owner_user_id IN ($1,$2)", []any{owner, other}},
			{"DELETE FROM users WHERE id IN ($1,$2)", []any{owner, other}},
		} {
			if _, err := db.Exec(q.sql, q.params...); err != nil {
				t.Error(err)
			}
		}
	})
	for i, id := range []string{owner, other} {
		if _, err = db.Exec("INSERT INTO users(id,mobile,full_name) VALUES($1,$2,'Profile fixture')", id, fmt.Sprintf("0909318600%d", i)); err != nil {
			t.Fatal(err)
		}
	}
	for _, shop := range []string{first, second} {
		if _, err = db.Exec("INSERT INTO stores(id,name,slug,owner_name,owner_user_id,referral_code) VALUES($1,$1,$1,'Profile fixture',$2,$1)", shop, owner); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = db.Exec("INSERT INTO seller_profiles(owner_user_id,plan_id,trial_used,expires_at) VALUES($1,'silver',true,now()+interval '1 month')", owner); err != nil {
		t.Fatal(err)
	}
	return membershipTest{db, repository.NewStoreRepository(db), owner, other, first, second}
}

func TestSellerProfileSharedNichesAndConcurrentProductLimit(t *testing.T) {
	f := prepareMembership(t)
	defer restoreContractsAfterTest(t, f.db)()
	setReviewedContractFixture(t, f.db, "seller", 2)
	ctx := context.Background()
	prefix := f.first + "-"
	t.Cleanup(func() {
		if _, err := f.db.Exec("DELETE FROM store_products WHERE store_id IN ($1,$2)", f.first, f.second); err != nil {
			t.Error(err)
		}
		if _, err := f.db.Exec("DELETE FROM products WHERE id LIKE $1", prefix+"%"); err != nil {
			t.Error(err)
		}
		if _, err := f.db.Exec("DELETE FROM niches WHERE id LIKE $1", prefix+"%"); err != nil {
			t.Error(err)
		}
	})
	if _, err := f.db.Exec("INSERT INTO niches(id,title,slug) SELECT $1::text||n, $1::text||n, $1::text||n FROM generate_series(1,11)n", prefix); err != nil {
		t.Fatal(err)
	}
	var values []any
	for i := 1; i <= 11; i++ {
		values = append(values, fmt.Sprintf("%s%d", prefix, i))
	}
	save := func(id, shop string, values []any) error {
		return f.repo.SaveStoreSettings(ctx, id, shop, map[string]any{"selectedNicheIds": values})
	}
	if err := save(f.owner, f.first, values[:10]); err != nil {
		t.Fatal(err)
	}
	if err := save(f.owner, f.second, values); !errors.Is(err, repository.ErrPlanNiches) {
		t.Fatalf("eleventh niche %v", err)
	}
	if err := save(f.other, f.second, values[:1]); !errors.Is(err, repository.ErrStoreForbidden) {
		t.Fatalf("changed another account %v", err)
	}
	for _, store := range []string{f.first, f.second} {
		s, err := f.repo.OwnedStore(ctx, f.owner, store)
		if err != nil || len(s.SelectedNicheIDs) != 10 || s.SelectedNicheIDs[0] != values[0] || s.ActivePlanID != "silver" {
			t.Fatalf("shared profile not loaded %s %v", store, err)
		}
	}
	var version int
	if err := f.db.QueryRow("SELECT COALESCE(NULLIF(seller_contract_version,0),2) FROM platform_settings WHERE id=1").Scan(&version); err != nil {
		t.Fatal(err)
	}
	extra := domain.Store{OwnerUserID: &f.owner, ID: "third-" + prefix, Slug: "third-" + prefix, OwnerType: "dropshipper", SignedContractVersion: version}
	if err := f.repo.RegisterStore(ctx, &extra, ""); !errors.Is(err, repository.ErrStorePlanLimit) {
		t.Fatalf("third shop %v", err)
	}
	if _, err := f.db.Exec("INSERT INTO products(id,title,slug,original_price,supplier_base_cost,platform_margin) SELECT $1::text||n, $1::text||n,$1::text||n,1200,1000,10 FROM generate_series(1,401)n", prefix); err != nil {
		t.Fatal(err)
	}
	var chosen []string
	for i := 1; i <= 399; i++ {
		chosen = append(chosen, fmt.Sprintf("%s%d", prefix, i))
	}
	if err := f.repo.SaveStoreProducts(ctx, f.owner, f.first, chosen); err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	outcomes := make(chan error, 2)
	go func() {
		<-start
		outcomes <- f.repo.SaveStoreProducts(ctx, f.owner, f.first, append(chosen, prefix+"400"))
	}()
	go func() {
		<-start
		outcomes <- f.repo.SaveStoreProducts(ctx, f.owner, f.second, []string{prefix + "401"})
	}()
	close(start)
	a, b := <-outcomes, <-outcomes
	if a != nil {
		a, b = b, a
	}
	if a != nil || !errors.Is(b, repository.ErrPlanProducts) {
		t.Fatalf("one remaining slot across two stores %v / %v", a, b)
	}
	p, err := f.repo.SellerProfile(ctx, f.owner)
	if err != nil || p.ProductCount != 400 || p.StoreCount != 2 || p.NicheLimit != 10 || p.ProductLimit != 400 {
		t.Fatalf("usage %+v %v", p, err)
	}
	if _, err = f.db.Exec("UPDATE seller_profiles SET expires_at=now()-interval '1 day' WHERE owner_user_id=$1", f.owner); err != nil {
		t.Fatal(err)
	}
	if err = f.repo.SaveStoreProducts(ctx, f.owner, f.first, []string{}); err != nil {
		t.Fatalf("removing products %v", err)
	}
	if err = f.repo.SaveStoreProducts(ctx, f.owner, f.first, chosen[:1]); !errors.Is(err, repository.ErrPlanExpired) {
		t.Fatalf("expiry %v", err)
	}
	if err = save(f.owner, f.first, values[:1]); err != nil {
		t.Fatal(err)
	}
	if err = save(f.owner, f.second, values[:2]); !errors.Is(err, repository.ErrPlanExpired) {
		t.Fatalf("added to expired plan: %v", err)
	}
}

func TestSellerProfileDomainOwnershipAndTrustLifecycle(t *testing.T) {
	f := prepareMembership(t)
	ctx := context.Background()
	host := f.first + ".example.com"
	t.Cleanup(func() { customdomain.DefaultAllowCache.Invalidate(host) })
	call := func(role, user, hostname, store, body string, want int) trustState {
		t.Helper()
		method := http.MethodGet
		if body != "" {
			method = http.MethodPut
		}
		r := httptest.NewRequest(method, "https://"+hostname+"/?storeId="+store, strings.NewReader(body))
		if role != "public" {
			r = r.WithContext(context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: user, Role: role}))
		}
		rec := httptest.NewRecorder()
		storeTrustHandler(f.db, role)(rec, r)
		if rec.Code != want {
			t.Fatalf("role %s got %d want %d", role, rec.Code, want)
		}
		var state trustState
		if want == 200 {
			if err := json.Unmarshal(rec.Body.Bytes(), &state); err != nil {
				t.Fatal(err)
			}
		}
		return state
	}
	submit := fmt.Sprintf(`{"action":"submit","revision":0,"domain":%q,"enamadId":"12345","code":"ABCd12345"}`, host)
	call("seller", f.other, host, f.first, "", 404)
	call("seller", f.other, host, f.first, submit, 403)
	call("seller", f.owner, host, f.first, submit, 409)
	call("seller", f.owner, host, f.first, `{"action":"verify","revision":0}`, 400)
	call("admin", f.owner, host, f.first, `{"action":"verify","revision":0}`, 403)
	call("seller", f.owner, host, f.first, strings.Replace(submit, "ABCd12345", "<b>code</b>", 1), 400)
	d, err := f.repo.RequestDomain(ctx, f.owner, f.first, host)
	if err != nil {
		t.Fatal(err)
	}
	if replay, e := f.repo.RequestDomain(ctx, f.owner, f.first, host); e != nil || d.RequestID == "" || replay.RequestID != d.RequestID || replay.Token != d.Token {
		t.Fatal("domain retry did not recover persisted request", e)
	}
	if _, err = f.repo.RequestDomain(ctx, f.owner, f.second, f.second+".example.com"); !errors.Is(err, repository.ErrPlanDomains) {
		t.Fatalf("domain quota %v", err)
	}
	resolver := membershipDNS{host: host, proof: d.Token, ip: "203.0.113.8"}
	if err = f.repo.VerifyOwnedDomain(ctx, f.owner, host, "edge.example.com", resolver); err == nil {
		t.Fatal("DNS without platform approval")
	}
	var approval string
	if err = f.db.QueryRow("UPDATE pending_approvals SET status='approved' WHERE entity_type='custom_domain' AND target_id=$1 RETURNING id", f.first).Scan(&approval); err != nil {
		t.Fatal(err)
	}
	admin := repository.NewAdminRepository(f.db)
	bad := resolver
	bad.proof = "unmatched"
	if err = admin.ActivateApprovedDomain(ctx, approval, "edge.example.com", bad); err == nil {
		t.Fatal("bad proof accepted")
	}
	if err = admin.ActivateApprovedDomain(ctx, approval, "edge.example.com", resolver); err != nil {
		t.Fatal(err)
	}
	if shop, err := f.repo.OwnedStore(ctx, f.owner, f.first); err != nil || shop.CustomDomain != host {
		t.Fatalf("missing domain %v", err)
	}
	call("seller", f.owner, host, f.second, submit, 409)
	call("seller", f.owner, host, f.first, submit, 200)
	if s := call("public", "", host, f.first, "", 200); s.Status != "none" || s.Code != "" {
		t.Fatal("pending exposed")
	}
	call("admin", f.other, host, f.first, `{"action":"approve","revision":0}`, 409)
	call("admin", f.other, host, f.first, `{"action":"approve","revision":1}`, 200)
	call("admin", f.other, host, f.first, `{"action":"verify","revision":2}`, 200)
	var trustNotices int
	if err := f.db.QueryRow(`SELECT count(*) FROM notification_outbox WHERE recipient_user_id=$1 AND payload->>'store_id'=$2 AND payload->>'entity_type'='trust' AND payload->>'panel'='seller' AND payload->>'status'='approved'`, f.owner, f.first).Scan(&trustNotices); err != nil || trustNotices != 1 {
		t.Fatal("trust notices", trustNotices, err)
	}
	if s := call("public", "", host, f.first, "", 200); !s.PlatformVerified || s.Status != "approved" || s.Code != "ABCd12345" {
		t.Fatal("approved seal missing")
	}
	if s := call("public", "", "central.example.com", f.first, "", 200); s.Status != "none" || s.Code != "" || !s.PlatformVerified {
		t.Fatal("seal exposed on wrong domain")
	}
	if err = f.repo.DisableOwnedDomain(ctx, f.other, host); err == nil {
		t.Fatal("cross-account disable")
	}
	if err = f.repo.DisableOwnedDomain(ctx, f.owner, host); err != nil {
		t.Fatal(err)
	}
	if s := call("seller", f.owner, host, f.first, "", 200); s.Code != "" || s.Status != "none" || s.Revision != 4 {
		t.Fatalf("seal not revoked %+v", s)
	}
	if shop, err := f.repo.OwnedStore(ctx, f.owner, f.first); err != nil || shop.CustomDomain != "" {
		t.Fatalf("disabled domain %v", err)
	}
}
