package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/drup/platform/internal/testdb"
)

func TestPublicCatalogEligibility(t *testing.T) {
	for _, tc := range []struct {
		query string
		want  bool
	}{
		{"?limit=24&productLinks=1", true}, {"?sort=cheapest", true}, {"?cursor=abc", true},
		{"?search=test&suggest=1", true}, {"?search=test", true},
		{"?storeSlug=seller", false}, {"?storeSlug=central", false}, {"?storefront=1", false},
		{"?includeInactive=1", false}, {"?widget=1", false}, {"?storeSlug=&storeSlug=x", false},
	} {
		req := httptest.NewRequest("GET", "/api/v1/products"+tc.query, nil)
		if eligibleCatalogRead(req) != tc.want {
			t.Errorf("query %q", tc.query)
		}
	}
	for _, header := range []string{"Cookie", "Authorization"} {
		req := httptest.NewRequest("GET", "/api/v1/products", nil)
		req.Header.Set(header, "private")
		if eligibleCatalogRead(req) {
			t.Errorf("accepted %s", header)
		}
	}
}

func TestPublicCatalogCoalesces(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	cache := newPublicCatalogCache(db)
	var calls atomic.Int32
	h := cache.wrap(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		time.Sleep(30 * time.Millisecond)
		writeCatalogResponse(w, productPriceBoundsResponse{Count: 2}, true)
	})
	var wg sync.WaitGroup
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			got := perf01HTTPGet(t, h, "/api/v1/products/price-bounds")
			if got.Code != 200 || got.Body.Len() == 0 {
				t.Error("missing response")
			}
		}()
	}
	wg.Wait()
	if calls.Load() != 1 {
		t.Errorf("expected one computation, got %d", calls.Load())
	}
}

func TestPublicCatalogRecordsSearchOnHits(t *testing.T) {
	repo, stores := perf01HTTPRepos(t)
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	path := "/api/v1/products/?search=cacheprobexyz"
	count := func() int {
		var n int
		if err := db.QueryRow("SELECT COUNT(*) FROM search_queries WHERE term_normalized='cacheprobexyz'").Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	before := count()
	misses := 0
	list := newPublicCatalogCache(db).wrap(func(w http.ResponseWriter, r *http.Request) {
		misses++
		handleProductsList(w, r, r.Context(), repo, stores, nil)
	})
	for i := 0; i < 3; i++ {
		perf01DecodeList(t, perf01HTTPGet(t, list, path))
	}
	if count()-before != 3 || misses > 2 {
		t.Fatalf("events %d, computations %d", count()-before, misses)
	}
	perf01HTTPGet(t, list, path+"&suggest=1")
	if count()-before != 3 {
		t.Fatal("suggestion logged as demand")
	}
}

func TestPublicCatalogCacheFreshness(t *testing.T) {
	repo, stores := perf01HTTPRepos(t)
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	cache := newPublicCatalogCache(db)
	calls := 0
	list := cache.wrap(func(w http.ResponseWriter, r *http.Request) {
		calls++
		handleProductsList(w, r, r.Context(), repo, stores, nil)
	})
	const path = "/api/v1/products?category=perf01-cat&sort=cheapest&limit=5"
	read := func() ProductListPageResponse {
		return perf01DecodeList(t, perf01HTTPGet(t, list, path))
	}
	// Initial price-index construction is itself a committed write.
	read()
	page := read()
	before := calls
	if len(page.Items) != 5 || read().Items[0].ID != page.Items[0].ID || before != calls {
		t.Fatal("warm page not reused")
	}
	id := page.Items[0].ID
	// The same anonymous page must reflect admin originality edits on the
	// first read after commit, even when it was already served from cache.
	for _, original := range []bool{!page.Items[0].IsOriginal, page.Items[0].IsOriginal} {
		body := `{"isOriginal":false}`
		if original {
			body = `{"isOriginal":true}`
		}
		w := httptest.NewRecorder()
		wr69AdminProducts(w, httptest.NewRequest("PATCH", "/api/v1/admin/products/"+id+"/originality", strings.NewReader(body)), db)
		if w.Code != 200 || read().Items[0].IsOriginal != original {
			t.Fatalf("catalog did not reflect originality=%t after PATCH: %d", original, w.Code)
		}
	}
	read()
	before = calls
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err = tx.Exec("UPDATE products SET is_active=false WHERE id=$1", id); err != nil {
		t.Fatal(err)
	}
	if read().Items[0].ID != id || before != calls {
		t.Fatal("uncommitted edit visible")
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Exec("UPDATE products SET is_active=true WHERE id=$1", id) })
	if read().Items[0].ID == id || before == calls {
		t.Fatal("committed change ignored")
	}
	read()
	before = calls
	req := httptest.NewRequest("GET", path, nil)
	req.Header.Set("Authorization", "private")
	list(httptest.NewRecorder(), req)
	if calls != before+1 {
		t.Fatal("authenticated read reused public page")
	}
}

func TestPublicCatalogVersionAndDeadlines(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	cache := newPublicCatalogCache(db)
	ctx := context.Background()
	stamp, err := cache.generation(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("UPDATE categories SET title=title"); err != nil {
		t.Fatal(err)
	}
	next, err := cache.generation(ctx)
	if err != nil || next == stamp {
		t.Fatal("category update did not invalidate")
	}
	now := time.Now()
	cache.put("page", stamp, []byte("x"), now.Add(time.Second))
	if cache.get("page", stamp, now) == nil || cache.get("page", next, now) != nil || cache.get("page", stamp, now.Add(time.Second)) != nil {
		t.Fatal("generation or deadline ignored")
	}
}
