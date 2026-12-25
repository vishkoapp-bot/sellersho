package main

import (
	"net/http"
	"strings"
	"unicode/utf8"
)

func (h *SupplierHandlers) HandleAdminSupplierCatalog(w http.ResponseWriter, r *http.Request, supplierID string) {
	if !t01MethodOnly(w, r, http.MethodGet) {
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	query := r.URL.Query()
	status := query.Get("status")
	if status == "" {
		status = "all"
	}
	search := strings.TrimSpace(query.Get("q"))
	opts, err := parseListPage(r)
	if err != nil || len(opts.Cursor) > 256 || utf8.RuneCountInString(search) > 100 || (status != "all" && status != "active" && status != "inactive") {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "پارامترهای فهرست کالا معتبر نیست."})
		return
	}
	search = normalizePersianDigits(search)
	if strings.HasPrefix(strings.ToLower(search), "spn ") {
		search = strings.TrimSpace(search[4:])
	}
	page, err := h.supplierRepo.ListAdminSupplierCatalog(r.Context(), supplierID, status, search, opts)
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
