package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
)

func TestMonitoringAPIRequiresDirectSuperAdminCapability(t *testing.T) {
	service := auth.NewJWTService("monitoring-access-test-secret")
	handler := RequireCapabilities(service, "super_admin")(monitoringHandler(nil, service))
	issue := func(role string) string {
		t.Helper()
		token, err := service.GenerateToken("monitoring-test-user", "09120000000", "Monitoring Test", role, time.Hour)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	request := func(token string) int {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/monitoring/summary", nil)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res := httptest.NewRecorder()
		handler(res, req)
		return res.Code
	}
	if got := request(""); got != http.StatusUnauthorized {
		t.Fatalf("anonymous status = %d, want 401", got)
	}
	if got := request(issue("admin")); got != http.StatusForbidden {
		t.Fatalf("admin status = %d, want 403", got)
	}
	if got := request(issue("super_admin")); got != http.StatusServiceUnavailable {
		t.Fatalf("super admin reached handler status = %d, want 503", got)
	}
}

func TestMonitorPageBoundsPagination(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/?limit=1000&offset=-3", nil)
	limit, offset := monitorPage(req)
	if limit != 100 || offset != 0 {
		t.Fatalf("pagination = (%d,%d), want (100,0)", limit, offset)
	}
}

func TestMonitoringTextRedactsCredentials(t *testing.T) {
	got := redactMonitoringText("Authorization: Bearer abc.def.secret otp=123456")
	if strings.Contains(got, "abc.def.secret") || strings.Contains(got, "123456") {
		t.Fatalf("credential was retained in monitoring text: %q", got)
	}
}
