package main

import (
	"errors"
	"net/http"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
)

// Goal-dashboard roadmap signals, per store: durable link-share tick and
// ever-had-an-order. Registered beside the seller profile route.
func registerSellerSetupSignalRoutes(mux *http.ServeMux, jwt *auth.JWTService, store *repository.StoreRepository) {
	mux.HandleFunc("/api/v1/seller/stores/{slug}/setup-signals", RequireRoles(jwt, "seller")(func(w http.ResponseWriter, r *http.Request) {
		if !t01MethodOnly(w, r, http.MethodGet) {
			return
		}
		claims := r.Context().Value(userClaimsKey).(*auth.UserClaims)
		signals, err := store.StoreSetupSignals(r.Context(), claims.UserID, r.PathValue("slug"))
		if errors.Is(err, repository.ErrStoreNotOwned) {
			http.Error(w, `{"error":"store not found"}`, http.StatusNotFound)
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		t01WriteJSON(w, http.StatusOK, signals)
	}))
	mux.HandleFunc("/api/v1/seller/stores/{slug}/link-shared", RequireRoles(jwt, "seller")(func(w http.ResponseWriter, r *http.Request) {
		if !t01MethodOnly(w, r, http.MethodPost) {
			return
		}
		claims := r.Context().Value(userClaimsKey).(*auth.UserClaims)
		err := store.RecordStoreLinkShare(r.Context(), claims.UserID, r.PathValue("slug"))
		if errors.Is(err, repository.ErrStoreNotOwned) {
			http.Error(w, `{"error":"store not found"}`, http.StatusNotFound)
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		t01WriteJSON(w, http.StatusOK, map[string]bool{"linkShared": true})
	}))
}
