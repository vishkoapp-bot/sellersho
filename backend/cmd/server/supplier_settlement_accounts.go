package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/drup/platform/internal/repository"
)

func (h *SupplierHandlers) HandleSettlementAccounts(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)
	if supplierID == "" {
		t01WriteJSON(w, http.StatusForbidden, map[string]string{"error": "Supplier scope required"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		accounts, err := h.supplierRepo.ListSettlementAccounts(r.Context(), supplierID)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, accounts)
	case http.MethodPost:
		var account repository.SettlementAccountInput
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&account) != nil || decoder.Decode(new(json.RawMessage)) != io.EOF {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "اطلاعات حساب بانکی را بررسی کن."})
			return
		}
		saved, err := h.supplierRepo.AddSettlementAccount(r.Context(), supplierID, account)
		if errors.Is(err, repository.ErrInvalidSettlementAccount) {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "نام صاحب حساب، شماره کارت و شماره شبای معتبر را وارد کن."})
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusCreated, saved)
	default:
		writeMethodNotAllowed(w)
	}
}
