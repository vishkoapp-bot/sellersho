package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/google/uuid"
)

func TestAdminRegistrationStatsRequiresSuperAdmin(t *testing.T) {
	jwt := auth.NewJWTService("isolated-registration-stats-test-signing-key")
	handler := RequireCapabilities(jwt, "super_admin")(func(w http.ResponseWriter, r *http.Request) {
		handleAdminRegistrationStats(w, r, nil)
	})

	for _, role := range []string{"", "customer", "seller", "supplier", "admin"} {
		var token string
		want := http.StatusUnauthorized
		if role != "" {
			var err error
			token, err = jwt.GenerateTokenWithCapabilities(uuid.NewString(), "09010000000", "Fixture", role, []string{role}, time.Hour)
			if err != nil {
				t.Fatal(err)
			}
			want = http.StatusForbidden
		}
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/registration-stats", nil)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("role %q: status %d, want %d; body=%s", role, res.Code, want, strings.TrimSpace(res.Body.String()))
		}
	}

	token, err := jwt.GenerateTokenWithCapabilities(uuid.NewString(), "09010000000", "Fixture", "super_admin", []string{"super_admin"}, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/registration-stats", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, req)
	if res.Code != http.StatusInternalServerError {
		t.Fatalf("super_admin with nil db: status %d, want %d", res.Code, http.StatusInternalServerError)
	}
}
