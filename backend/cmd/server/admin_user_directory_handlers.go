package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func handleAdminUserDirectory(repo *repository.AdminRepository) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		suffix, detail := strings.CutPrefix(r.URL.Path, "/api/v1/admin/user-directory/")
		method := http.MethodPost
		if detail {
			method = http.MethodGet
		}
		if !t01MethodOnly(w, r, method) {
			return
		}
		if repo == nil {
			writeInternalError(w, errors.New("user directory unavailable"))
			return
		}
		if detail {
			userID, err := uuid.Parse(suffix)
			if err != nil {
				t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "حساب کاربری پیدا نشد."})
				return
			}
			profile, err := repo.GetDirectoryProfile(r.Context(), userID)
			if errors.Is(err, sql.ErrNoRows) {
				t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "حساب کاربری پیدا نشد."})
				return
			}
			if err != nil {
				writeInternalError(w, err)
				return
			}
			t01WriteJSON(w, http.StatusOK, profile)
			return
		}

		// Keep contact lookup terms out of request URLs and proxy access logs.
		var input struct {
			Search string `json:"search"`
			Role   string `json:"role"`
			Status string `json:"status"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&input); err != nil {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "درخواست جست‌وجو نامعتبر است."})
			return
		}
		search := strings.TrimSpace(input.Search)
		if !utf8.ValidString(search) || utf8.RuneCountInString(search) > 160 || strings.ContainsRune(search, 0) {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "عبارت جست‌وجو نامعتبر است."})
			return
		}
		switch input.Role {
		case "", "customer", "seller", "supplier", "super_admin", "admin", "warehouse_staff", "finance", "finance_specialist", "support_specialist", "logistics_specialist":
		default:
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "نقش انتخاب‌شده معتبر نیست."})
			return
		}
		if input.Status != "" && input.Status != "active" && input.Status != "inactive" {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "وضعیت انتخاب‌شده معتبر نیست."})
			return
		}
		opts, err := parseListPage(r)
		if err != nil || len(opts.Cursor) > 160 {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "درخواست صفحه‌بندی معتبر نیست."})
			return
		}
		page, err := repo.ListDirectoryUsers(r.Context(), search, input.Role, input.Status, opts)
		if isInvalidCursorError(err) {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "درخواست صفحه‌بندی معتبر نیست."})
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, page)
	}
}
