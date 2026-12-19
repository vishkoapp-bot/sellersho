package main

import (
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/drup/platform/internal/repository"
)

type customerWithdrawalTransferInput struct {
	TransferReference      string `json:"transfer_reference"`
	TransferReferenceCamel string `json:"transferReference"`
	TransferDate           string `json:"transfer_date"`
	TransferDateCamel      string `json:"transferDate"`
}

func parseCustomerWithdrawalTransferInput(req customerWithdrawalTransferInput) (string, *time.Time, error) {
	ref := strings.TrimSpace(req.TransferReference)
	if ref == "" {
		ref = strings.TrimSpace(req.TransferReferenceCamel)
	}
	if ref == "" || utf8.RuneCountInString(ref) > 100 {
		return "", nil, repository.ErrCustomerWithdrawalInvalidReference
	}
	rawDate := strings.TrimSpace(req.TransferDate)
	if rawDate == "" {
		rawDate = strings.TrimSpace(req.TransferDateCamel)
	}
	if rawDate == "" {
		return ref, nil, nil
	}
	date, err := time.Parse(time.RFC3339, rawDate)
	if err != nil {
		date, err = time.Parse("2006-01-02", rawDate)
	}
	if err != nil {
		return "", nil, errors.New("transfer_date must be RFC3339 or YYYY-MM-DD")
	}
	return ref, &date, nil
}

// handleT01AdminCustomerWithdrawalConfirmTransfer records the final paid
// transition after a finance operator has verified a manual bank transfer.
// The repository owns the transaction and idempotency rules.
func handleT01AdminCustomerWithdrawalConfirmTransfer(w http.ResponseWriter, r *http.Request, id string, finRepo *repository.FinanceRepository) {
	if !t01MethodOnly(w, r, http.MethodPost) {
		return
	}
	if finRepo == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}
	var req customerWithdrawalTransferInput
	if !t01DecodeJSON(w, r, &req) {
		return
	}
	ref, transferDate, err := parseCustomerWithdrawalTransferInput(req)
	if err != nil {
		if errors.Is(err, repository.ErrCustomerWithdrawalInvalidReference) {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "transfer_reference is required and must be at most 100 characters"})
			return
		}
		http.Error(w, `{"error":"transfer_date must be RFC3339 or YYYY-MM-DD"}`, http.StatusBadRequest)
		return
	}
	operator := wr69Operator(r)
	if err := finRepo.ConfirmCustomerWithdrawal(r.Context(), id, ref, operator, transferDate); err != nil {
		switch {
		case errors.Is(err, repository.ErrCustomerWithdrawalNotFound):
			http.Error(w, `{"error":"Withdrawal not found"}`, http.StatusNotFound)
		case errors.Is(err, repository.ErrCustomerWithdrawalState), errors.Is(err, repository.ErrCustomerWithdrawalHold), errors.Is(err, repository.ErrCustomerWithdrawalTransferConflict):
			http.Error(w, `{"error":"Withdrawal cannot be confirmed in its current state"}`, http.StatusConflict)
		case errors.Is(err, repository.ErrCustomerWithdrawalInvalidReference), errors.Is(err, repository.ErrCustomerWithdrawalInvalidOperator):
			http.Error(w, `{"error":"Invalid transfer confirmation"}`, http.StatusBadRequest)
		default:
			writeInternalError(w, err)
		}
		return
	}
	resp := map[string]interface{}{
		"success":           true,
		"id":                id,
		"status":            "paid",
		"transferReference": ref,
	}
	if transferDate != nil {
		resp["transferDate"] = transferDate.Format(time.RFC3339)
	}
	t01WriteJSON(w, http.StatusOK, resp)
}
