package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/drup/platform/internal/repository"
)

// Only the two anonymous central read routes install this wrapper. A hit
// still checks the primary DB on each request. No user decisions, credentials,
// supplier DTOs or response headers enter the cache.
type publicCatalogCache struct {
	db      *sql.DB
	mu      sync.Mutex
	pages   map[string]publicCatalogPage
	loading map[string]chan struct{}
}
type publicCatalogPage struct {
	generation int64
	body       []byte
	until      time.Time
}

func newPublicCatalogCache(db *sql.DB) *publicCatalogCache {
	return &publicCatalogCache{db: db, pages: make(map[string]publicCatalogPage), loading: make(map[string]chan struct{})}
}

func eligibleCatalogRead(r *http.Request) bool {
	if r.Method != http.MethodGet || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.Context().Value(userClaimsKey) != nil || len(r.URL.RawQuery) > 4096 {
		return false
	}
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return false
	}
	for _, param := range []string{"storeSlug", "storefront", "includeInactive", "widget"} {
		if q.Has(param) {
			return false
		}
	}
	return true
}

const catalogGenerationSQL = "SELECT COALESCE(SUM(generation),0)::bigint FROM public_catalog_generations"

func (c *publicCatalogCache) generation(ctx context.Context) (int64, error) {
	var version int64
	err := c.db.QueryRowContext(ctx, catalogGenerationSQL).Scan(&version)
	return version, err
}

func (c *publicCatalogCache) get(key string, version int64, now time.Time) []byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	p, ok := c.pages[key]
	if !ok || p.generation != version || !now.Before(p.until) {
		return nil
	}
	return p.body
}

func (c *publicCatalogCache) put(key string, version int64, body []byte, until time.Time) {
	if len(body) == 0 || len(body) > 256<<10 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	// Hard bound of 32 MiB of payload across filters, cursors and search terms.
	if len(c.pages) >= 128 {
		var victim string
		var first time.Time
		for k, p := range c.pages {
			if first.IsZero() || p.until.Before(first) {
				victim, first = k, p.until
			}
		}
		delete(c.pages, victim)
	}
	c.pages[key] = publicCatalogPage{version, body, until}
}

// Publish only explicitly successful, fully assembled responses. The
// handlers still handle errors, status codes and authorization as usual.
type catalogWriter struct {
	http.ResponseWriter
	request *http.Request
	body    []byte
}

func writeCatalogResponse(w http.ResponseWriter, v any, complete bool) {
	if capture, ok := w.(*catalogWriter); ok && complete {
		b, err := json.Marshal(v)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		capture.body = append(b, '\n')
		writePublicCatalogBytes(w, capture.request, capture.body)
		return
	}
	_ = json.NewEncoder(w).Encode(v)
}

func (c *publicCatalogCache) wrap(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !eligibleCatalogRead(r) {
			next(w, r)
			return
		}
		key := r.URL.RequestURI()
		ctx := r.Context()
		for {
			version, err := c.generation(ctx)
			if err != nil {
				next(w, r)
				return
			}
			if b := c.get(key, version, time.Now()); b != nil {
				// A cache hit must still record genuine search demand. Bounds
				// have no search side effect. Only the total is needed here.
				if q := r.URL.Query(); q.Get("search") != "" && q.Get("cursor") == "" && q.Get("suggest") != "1" && r.URL.Path != "/api/v1/products/price-bounds" {
					var page struct {
						Total int `json:"total"`
					}
					filter, err := parseCatalogPageFilter(r)
					if err == nil && json.Unmarshal(b, &page) == nil {
						recordCatalogSearch(ctx, r, repository.NewCatalogRepository(c.db), filter, "central", "central", page.Total)
					}
				}
				w.Header().Set("Content-Type", "application/json")
				writePublicCatalogBytes(w, r, b)
				return
			}
			c.mu.Lock()
			// A concurrent miss can finish between the lookup and this lock.
			if p, ok := c.pages[key]; ok && p.generation == version && time.Now().Before(p.until) {
				c.mu.Unlock()
				continue
			}
			if done := c.loading[key]; done != nil {
				c.mu.Unlock()
				select {
				case <-ctx.Done():
					return
				case <-done:
					continue // re-check the database after waiting
				}
			}
			done := make(chan struct{})
			c.loading[key] = done
			c.mu.Unlock()
			defer func() {
				c.mu.Lock()
				delete(c.loading, key)
				close(done)
				c.mu.Unlock()
			}()
			wrapped := &catalogWriter{ResponseWriter: w, request: r}
			next(wrapped, r)
			if len(wrapped.body) == 0 {
				return
			}
			// A cold price refresh can itself change the generation. Never tag an
			// earlier response with a later generation. Even absent any writes,
			// stop before the next timed price transition (including variant sales).
			var latest int64
			var boundary sql.NullTime
			err = c.db.QueryRowContext(ctx, `SELECT (`+catalogGenerationSQL+`), MIN(p.valid_until)
      FROM catalog_public_prices p JOIN stores s ON s.id=p.store_id
      WHERE s.slug='central' AND p.valid_until IS NOT NULL`).Scan(&latest, &boundary)
			if err != nil || latest != version {
				return
			}
			now := time.Now()
			until := now.Add(time.Minute)
			if boundary.Valid && boundary.Time.Before(until) {
				until = boundary.Time.Add(-time.Second)
			}
			if now.Before(until) {
				c.put(key, version, wrapped.body, until)
			}
			return
		}
	}
}
