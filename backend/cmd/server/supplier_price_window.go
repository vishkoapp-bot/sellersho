package main

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/drup/platform/internal/repository"
)

func (h *SupplierHandlers) handleSupplierPrices(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		writeMethodNotAllowed(w)
		return
	}
	page, err := strconv.Atoi(r.URL.Query().Get("page"))
	status := r.URL.Query().Get("status")
	if err != nil || page < 0 || page > 1000000 || (status != "pending" && status != "all" && status != "automatic" && status != "approved" && status != "rejected") {
		t01WriteJSON(w, 400, map[string]string{"error": "فیلتر نامعتبر است."})
		return
	}
	history, err := h.pricingRepo.PriceHistory(r.Context(), status, page, r.URL.Query().Get("id"))
	if err != nil {
		writeInternalError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	t01WriteJSON(w, 200, history)
}

func (h *SupplierHandlers) handlePriceWindows(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case "GET":
		rules, err := h.pricingRepo.PriceWindows(r.Context())
		if err != nil {
			writeInternalError(w, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		t01WriteJSON(w, 200, rules)
	case "PUT", "DELETE":
		var body struct {
			Scope *string `json:"scope"`
			Days  *int    `json:"days"`
			Cap   *int    `json:"capBps"`
		}
		remove := r.Method == "DELETE"
		if err := decodeMoneyJSON(http.MaxBytesReader(w, r.Body, 4096), &body, true); err != nil || body.Scope == nil || (!remove && (body.Days == nil || body.Cap == nil)) {
			t01WriteJSON(w, 400, map[string]string{"error": repository.ErrPriceWindow.Error()})
			return
		}
		rule := repository.PriceWindow{Scope: *body.Scope}
		if !remove {
			rule.Days = *body.Days
			rule.Cap = *body.Cap
		}
		err := h.pricingRepo.SavePriceWindow(r.Context(), rule, remove, adminClaimsUserID(r))
		if errors.Is(err, repository.ErrPriceWindow) {
			t01WriteJSON(w, 400, map[string]string{"error": err.Error()})
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, 200, map[string]any{"saved": true, "scope": rule.Scope})
	default:
		writeMethodNotAllowed(w)
	}
}
