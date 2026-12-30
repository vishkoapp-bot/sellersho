package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/drup/platform/internal/repository"
	"github.com/lib/pq"
)

func handleProductFieldReview(w http.ResponseWriter, r *http.Request, repo *repository.SupplierRepository) {
	w.Header().Set("Content-Type", "application/json")
	id := strings.TrimPrefix(r.URL.Path, "/api/v1/admin/product-field-reviews/")
	if id == "" || strings.Contains(id, "/") {
		http.NotFound(w, r)
		return
	}
	fail := func(e error) {
		var dbErr *pq.Error
		if errors.As(e, &dbErr) {
			writeInternalError(w, e)
			return
		}
		status := http.StatusBadRequest
		if errors.Is(e, sql.ErrNoRows) {
			status = 404
		}
		w.WriteHeader(status)
		json.NewEncoder(w).Encode(map[string]string{"error": e.Error()})
	}
	if r.Method == http.MethodPut {
		var body struct {
			Fields []repository.FieldDecision `json:"fields"`
			Edits  map[string]any             `json:"edits"`
		}
		if e := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&body); e != nil {
			fail(e)
			return
		}
		if !validProposalMedia(body.Edits) {
			fail(errors.New("تصویر معتبر نیست."))
			return
		}
		if e := repo.SaveFieldReview(r.Context(), id, callerUserID(r), body.Fields, body.Edits); e != nil {
			fail(e)
			return
		}
	} else if r.Method != http.MethodGet {
		w.WriteHeader(405)
		return
	}
	data, e := repo.GetAdminFieldReview(r.Context(), id)
	if e != nil {
		fail(e)
		return
	}
	json.NewEncoder(w).Encode(data)
}
