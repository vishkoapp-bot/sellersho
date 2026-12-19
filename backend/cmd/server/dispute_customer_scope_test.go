package main

import (
	"testing"

	"github.com/drup/platform/internal/auth"
)

func TestCustomerDisputeScopePolicy(t *testing.T) {
	tests := []struct {
		name   string
		claims *auth.UserClaims
		want   bool
	}{
		{name: "customer only", claims: &auth.UserClaims{UserID: "customer", Capabilities: []string{"customer"}}, want: true},
		{name: "customer plus support", claims: &auth.UserClaims{UserID: "operator", Capabilities: []string{"customer", "support_specialist"}}, want: false},
		{name: "customer plus finance", claims: &auth.UserClaims{UserID: "operator", Capabilities: []string{"customer", "finance"}}, want: false},
		{name: "admin", claims: &auth.UserClaims{UserID: "operator", Capabilities: []string{"admin"}}, want: false},
		{name: "missing claims", claims: nil, want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := customerScopedDispute(tt.claims); got != tt.want {
				t.Fatalf("customerScopedDispute() = %v, want %v", got, tt.want)
			}
		})
	}
}
