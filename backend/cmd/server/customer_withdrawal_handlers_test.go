package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
)

func TestParseCustomerWithdrawalTransferInput(t *testing.T) {
	date := "2026-12-11"
	ref, parsed, err := parseCustomerWithdrawalTransferInput(customerWithdrawalTransferInput{
		TransferReferenceCamel: "  TRF-42  ",
		TransferDate:           date,
	})
	if err != nil {
		t.Fatalf("parse valid input: %v", err)
	}
	if ref != "TRF-42" || parsed == nil || !parsed.Equal(time.Date(2026, 12, 11, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("parsed input = %q, %v", ref, parsed)
	}
	if _, _, err := parseCustomerWithdrawalTransferInput(customerWithdrawalTransferInput{}); !errors.Is(err, repository.ErrCustomerWithdrawalInvalidReference) {
		t.Fatalf("empty reference error = %v, want invalid reference", err)
	}
	if _, _, err := parseCustomerWithdrawalTransferInput(customerWithdrawalTransferInput{TransferReference: string(make([]rune, 101))}); !errors.Is(err, repository.ErrCustomerWithdrawalInvalidReference) {
		t.Fatalf("long reference error = %v, want invalid reference", err)
	}
	if _, _, err := parseCustomerWithdrawalTransferInput(customerWithdrawalTransferInput{TransferReference: "TRF-42", TransferDate: "not-a-date"}); err == nil {
		t.Fatal("invalid date unexpectedly accepted")
	}
}

func TestCustomerWithdrawalConfirmTransferRoleGate(t *testing.T) {
	jwt := auth.NewJWTService("customer-withdrawal-route-test-key")
	handler := RequireRoles(jwt, "finance", "finance_specialist", "admin")(func(w http.ResponseWriter, r *http.Request) {
		t01WriteJSON(w, http.StatusNoContent, map[string]bool{"reached": true})
	})
	for _, tc := range []struct {
		name, role string
		want       int
	}{
		{name: "customer denied", role: "customer", want: http.StatusForbidden},
		{name: "finance allowed", role: "finance", want: http.StatusNoContent},
		{name: "finance specialist allowed", role: "finance_specialist", want: http.StatusNoContent},
		{name: "admin allowed", role: "admin", want: http.StatusNoContent},
	} {
		t.Run(tc.name, func(t *testing.T) {
			token, err := jwt.GenerateTokenWithCapabilities("route-test-user", "09000040703", "Route Test", tc.role, []string{tc.role}, time.Hour)
			if err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/customer-withdrawals/id/confirm-transfer", nil)
			req.Header.Set("Authorization", "Bearer "+token)
			res := httptest.NewRecorder()
			handler(res, req)
			if res.Code != tc.want {
				t.Fatalf("role %s status = %d, want %d", tc.role, res.Code, tc.want)
			}
		})
	}
}
