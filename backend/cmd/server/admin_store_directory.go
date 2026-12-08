package main

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/drup/platform/internal/repository"
)

func handleAdminStoreProfile(w http.ResponseWriter, r *http.Request, id string, repo *repository.AdminRepository) {
	if !t01MethodOnly(w, r, http.MethodGet) {
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	section := r.URL.Query().Get("section")
	if id == "" || len(id) > 50 || strings.Contains(id, "/") || (section != "" && section != "products" && section != "orders") {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "درخواست پرونده معتبر نیست."})
		return
	}
	var data any
	var err error
	if section == "" {
		data, err = repo.GetStoreProfile(r.Context(), id)
	} else {
		opts, parseErr := parseListPage(r)
		if parseErr != nil || len(opts.Cursor) > 256 {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "صفحهٔ درخواستی معتبر نیست."})
			return
		}
		data, err = repo.ListStoreActivity(r.Context(), id, section == "orders", opts)
	}
	switch {
	case errors.Is(err, sql.ErrNoRows):
		t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "پروندهٔ ویترین پیدا نشد."})
	case isInvalidCursorError(err):
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "صفحهٔ درخواستی معتبر نیست."})
	case err != nil:
		writeInternalError(w, err)
	default:
		t01WriteJSON(w, http.StatusOK, data)
	}
}

func handleAdminStoreDirectory(w http.ResponseWriter, r *http.Request, repo *repository.AdminRepository) {
	if !t01MethodOnly(w, r, http.MethodGet) {
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	query := r.URL.Query()
	ownerType, status := query.Get("ownerType"), query.Get("status")
	search := strings.TrimSpace(query.Get("q"))
	opts, err := parseListPage(r)
	validStatus := status == "" || status == "active" || status == "pending" || status == "suspended" || status == "rejected"
	if err != nil || len(opts.Cursor) > 256 || utf8.RuneCountInString(search) > 100 || !validStatus || (ownerType != "" && ownerType != "dropshipper") {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "فیلترهای فهرست ویترین‌ها معتبر نیستند."})
		return
	}
	page, err := repo.ListStoreDirectory(r.Context(), ownerType, status, normalizePersianDigits(search), opts)
	if isInvalidCursorError(err) {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "صفحهٔ درخواستی معتبر نیست."})
		return
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, page)
}
