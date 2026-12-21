package main

import (
	"context"
	"database/sql"
	"net/http"
	"strings"
	"time"

	"github.com/drup/platform/internal/contentpolicy"
	"github.com/drup/platform/internal/repository"
)

func partnerProductsHandler(db *sql.DB) http.HandlerFunc {
	repo := repository.NewCatalogRepository(db)
	// Cache anonymous projections only. The same generation counter that
	// invalidates the public catalog tracks supplier, stock and visibility edits.
	feed := newPublicCatalogCache(db).wrap(func(w http.ResponseWriter, r *http.Request) {
		items, err := repo.ListPartnerProducts(r.Context())
		if err != nil {
			writeInternalError(w, err)
			return
		}
		const limit = 12
		products := make([]repository.PartnerProduct, 0, limit)
		for _, item := range items {
			item.Title, item.CategoryTitle = strings.TrimSpace(item.Title), strings.TrimSpace(item.CategoryTitle)
			if !templateProductID.MatchString(item.ID) || !templateSlug.MatchString(item.CategorySlug) ||
				item.Title == "" || !contentpolicy.ValidText(item.Title, 255) ||
				item.CategoryTitle == "" || !contentpolicy.ValidText(item.CategoryTitle, 100) ||
				!contentpolicy.UploadPath(item.ImageURL, "products") {
				continue
			}
			products = append(products, item)
			if len(products) == limit {
				break
			}
		}
		writeCatalogResponse(w, map[string]any{"products": products}, true)
	})
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
			return
		}
		if r.URL.RawQuery != "" {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "پارامتر درخواست معتبر نیست."})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
		defer cancel()
		feed(w, r.WithContext(ctx))
	}
}
