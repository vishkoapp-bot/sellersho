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
