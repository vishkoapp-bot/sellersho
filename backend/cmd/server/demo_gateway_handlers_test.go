package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDemoGatewayEnvironmentGateHidesSimulatorOutsideDev(t *testing.T) {
	called := false
	handler := demoGatewayEnvironmentGate("production", func(http.ResponseWriter, *http.Request) { called = true })
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/v1/payments/demo-gateway/status", nil))
	if res.Code != http.StatusNotFound || called {
		t.Fatalf("production demo gateway was reachable: code=%d called=%v", res.Code, called)
	}
}

func TestDemoGatewayEnvironmentGateAllowsExplicitDev(t *testing.T) {
	called := false
	handler := demoGatewayEnvironmentGate("development", func(w http.ResponseWriter, _ *http.Request) {
		called = true
		w.WriteHeader(http.StatusNoContent)
	})
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/v1/payments/demo-gateway/status", nil))
	if res.Code != http.StatusNoContent || !called {
		t.Fatalf("development demo gateway was blocked: code=%d called=%v", res.Code, called)
	}
}
