package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestAdminStoreDirectoryReturnsActualDatesAndSearchesAllStates(t *testing.T) {
	db := supplierFlowDB(t)
	prefix := "directory-" + uuid.NewString()[:8]
	for _, row := range []struct{ suffix, name, ownerType, status string }{
		{"active", "فروشگاه کیف", "dropshipper", "active"},
		{"pending", "ویترین دوم", "dropshipper", "pending"},
		{"central", "فروشگاه مرکزی", "central", "active"},
	} {
		id := prefix + "-" + row.suffix
		_, err := db.Exec(`INSERT INTO stores(id, name, slug, owner_type, owner_name, status, created_at)
			VALUES ($1, $2, $1, $3, $4, $5, '2026-11-30T12:00:00Z')`, id, row.name, row.ownerType, "مالک کیان "+prefix, row.status)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = db.Exec(`DELETE FROM stores WHERE id=$1`, id) })
	}
	repo := repository.NewAdminRepository(db)
	request := func(query string, expected int) repository.ListPage[repository.AdminStoreDirectoryRow] {
		t.Helper()
		w := httptest.NewRecorder()
		handleAdminStoreDirectory(w, httptest.NewRequest(http.MethodGet, "/api/v1/admin/stores?"+query, nil), repo)
		if w.Code != expected {
			t.Fatalf("directory returned %d: %s", w.Code, w.Body)
		}
		var page repository.ListPage[repository.AdminStoreDirectoryRow]
		if expected == http.StatusOK {
			if err := json.Unmarshal(w.Body.Bytes(), &page); err != nil {
				t.Fatal(err)
			}
		}
		return page
	}
	query := "ownerType=dropshipper&limit=1&q=" + url.QueryEscape("مالك كيان "+prefix)
	first := request(query, http.StatusOK)
	second := request(query+"&cursor="+url.QueryEscape(first.NextCursor), http.StatusOK)
	if len(first.Items) != 1 || !first.HasMore || len(second.Items) != 1 || second.HasMore || first.Items[0].ID == second.Items[0].ID || first.Items[0].CreatedAt.IsZero() {
		t.Fatalf("unexpected directory pages: %+v %+v", first, second)
	}
	pending := request(query+"&status=pending", http.StatusOK)
	if len(pending.Items) != 1 || pending.Items[0].ID != prefix+"-pending" {
		t.Fatalf("pending directory matcher: %+v", pending)
	}
	request("cursor=invalid", http.StatusBadRequest)
}

func TestAdminStoreProfileScopesOwnerProductsAndOrders(t *testing.T) {
	db := supplierFlowDB(t)
	prefix := "profile-" + uuid.NewString()[:8]
	owner := uuid.NewString()
	mobile := "09" + strings.ReplaceAll(owner[:13], "-", "")[:9]
	if _, err := db.Exec(`INSERT INTO users(id,mobile,full_name,email) VALUES($1,$2,'Fixture owner','profile@example.invalid')`, owner, mobile); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Exec(`DELETE FROM users WHERE id=$1`, owner) })
	for _, suffix := range []string{"one", "two"} {
		id := prefix + "-" + suffix
		if _, err := db.Exec(`INSERT INTO stores(id,name,slug,owner_name,owner_user_id,status,custom_store_margin_override)
			VALUES($1,$1,$1,'Owner label',$2,'active',0)`, id, owner); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = db.Exec(`DELETE FROM stores WHERE id=$1`, id) })
		if _, err := db.Exec(`INSERT INTO orders(id,order_number,store_id,store_name,total_amount,payable_amount,customer_full_name,customer_phone,
			customer_province,customer_city,customer_address,customer_postal_code,tracking_code)
			VALUES($1,$1,$2,$2,5000,5000,'Customer','09000000000','Test','Test','private fixture address','1234567890',$1)`, id+"-ord", id); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = db.Exec(`DELETE FROM orders WHERE id=$1`, id+"-ord") })
	}
	id := prefix + "-one"
	if _, err := db.Exec(`INSERT INTO store_domains(domain,store_id,verification_token) VALUES($1,$2,'private-fixture-token')`, prefix+".example.invalid", id); err != nil {
		t.Fatal(err)
	}
	fixture := supplierFlowSeed(t, db)
	if _, err := db.Exec(`INSERT INTO store_products (store_id,product_id) VALUES($1,$2)`, id, fixture.product); err != nil {
		t.Fatal(err)
	}
	repo := repository.NewAdminRepository(db)
	get := func(id, query string, status int) []byte {
		t.Helper()
		w := httptest.NewRecorder()
		handleAdminStoreProfile(w, httptest.NewRequest(http.MethodGet, "/?"+query, nil), id, repo)
		if w.Code != status || w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("profile returned %d: %s", w.Code, w.Body)
		}
		if strings.Contains(w.Body.String(), "private fixture address") || strings.Contains(w.Body.String(), "private-fixture-token") {
			t.Fatal("profile returned data outside its display fields")
		}
		return w.Body.Bytes()
	}
	var profile repository.AdminStoreProfile
	if err := json.Unmarshal(get(id, "", 200), &profile); err != nil || profile.AccountEmail != "profile@example.invalid" || profile.MarginOverride == nil || *profile.MarginOverride != 0 || profile.OrderCount != 1 || profile.ProductCount != 1 || len(profile.Domains) != 1 {
		t.Fatalf("unexpected profile: %+v (%v)", profile, err)
	}
	// The profile must use the same verified, approved host as the seller's share link.
	host := prefix + ".example.invalid"
	checkDomain := func(want, state string) {
		t.Helper()
		var p repository.AdminStoreProfile
		if err := json.Unmarshal(get(id, "", 200), &p); err != nil || p.CustomDomain != want || len(p.Domains) != 1 || p.Domains[0].Status != state {
			t.Fatalf("admin domain %q, want %q (%s), err=%v", p.CustomDomain, want, state, err)
		}
	}
	checkDomain("", "pending_dns")
	if _, err := db.Exec(`UPDATE store_domains SET status='active', verified_at=now() WHERE store_id=$1`, id); err != nil {
		t.Fatal(err)
	}
	checkDomain("", "pending_dns")
	approval := "req-" + uuid.NewString()
	if _, err := db.Exec(`INSERT INTO pending_approvals(id,entity_type,target_id,title,requested_data,requested_by,status)
		VALUES($1,'custom_domain',$2,'Fixture',jsonb_build_object('value',$3::text),$4,'approved')`, approval, id, host, owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Exec(`DELETE FROM pending_approvals WHERE id=$1`, approval) })
	checkDomain(host, "active")
	if _, err := db.Exec(`UPDATE store_domains SET status='disabled',verified_at=NULL WHERE store_id=$1`, id); err != nil {
		t.Fatal(err)
	}
	checkDomain("", "disabled")
	for section, want := range map[string]string{"orders": id + "-ord", "products": fixture.product} {
		var items repository.ListPage[repository.AdminStoreActivityRow]
		if err := json.Unmarshal(get(id, "section="+section, 200), &items); err != nil || len(items.Items) != 1 || items.Items[0].ID != want {
			t.Fatalf("unexpected %s page: %+v (%v)", section, items, err)
		}
	}
	get(prefix+"-missing", "section=orders", 404)
	get(id, "section=orders&cursor=invalid", 400)
}

func TestAdminBannerSchedulingAndAtomicUpdate(t *testing.T) {
	db := supplierFlowDB(t)
	create := httptest.NewRecorder()
	handleT01AdminBanners(create, httptest.NewRequest(http.MethodPost, "/api/v1/admin/banners", strings.NewReader(`{"title":"بنر زمان‌بندی","imageUrl":"/static/uploads/banners/example.webp","position":"secondary","startsAt":"2099-12-08T10:00:00Z"}`)), db)
	var saved struct{ ID string }
	if err := json.Unmarshal(create.Body.Bytes(), &saved); create.Code != http.StatusCreated || err != nil || saved.ID == "" {
		t.Fatalf("create returned %d: %s", create.Code, create.Body)
	}
	t.Cleanup(func() { _, _ = db.Exec(`DELETE FROM banners WHERE id=$1`, saved.ID) })
	modify := func(body string, want int) {
		t.Helper()
		w := httptest.NewRecorder()
		handleT01AdminBannerByID(w, httptest.NewRequest(http.MethodPut, "/", strings.NewReader(body)), db, saved.ID)
		if w.Code != want {
			t.Fatalf("update returned %d: %s", w.Code, w.Body)
		}
	}
	visible := func(position string) *t01Banner {
		t.Helper()
		w := httptest.NewRecorder()
		handleT01Banners(w, httptest.NewRequest(http.MethodGet, "/?position="+position, nil), db)
		var result struct{ Banners []t01Banner }
		if err := json.Unmarshal(w.Body.Bytes(), &result); w.Code != http.StatusOK || err != nil {
			t.Fatalf("public returned %d: %s", w.Code, w.Body)
		}
		for _, banner := range result.Banners {
			if banner.ID == saved.ID {
				return &banner
			}
		}
		return nil
	}
	if visible("secondary") != nil {
		t.Fatal("future banner is public")
	}
	modify(`{"title":"نباید ذخیره شود","linkUrl":"javascript:alert(1)"}`, http.StatusBadRequest)
	modify(`{"startsAt":null,"endsAt":"2000-01-01T00:00:00Z"}`, http.StatusOK)
	if visible("secondary") != nil {
		t.Fatal("expired banner is public")
	}
	modify(`{"endsAt":null,"linkUrl":"/catalog?category=test","position":"promo","sortOrder":3}`, http.StatusOK)
	if banner := visible("promo"); banner == nil || banner.Title != "بنر زمان‌بندی" || banner.LinkURL != "/catalog?category=test" || banner.SortOrder != 3 || visible("secondary") != nil {
		t.Fatalf("saved configuration did not control the public slot: %+v", banner)
	}
	modify(`{"isActive":false}`, http.StatusOK)
	if visible("promo") != nil {
		t.Fatal("inactive banner is public")
	}
}
