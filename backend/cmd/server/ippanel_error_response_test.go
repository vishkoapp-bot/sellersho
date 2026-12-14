package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestIPPanelUnavailableKeepsProviderDetailsOutOfResponse(t *testing.T) {
	w := httptest.NewRecorder()
	w.Header().Set("X-Request-ID", "request-for-sms-provider")
	secretDetail := "provider rejected token=private-upstream-detail"
	writeIPPanelUnavailable(w, errors.New(secretDetail))

	if w.Code != http.StatusBadGateway || strings.Contains(w.Body.String(), secretDetail) {
		t.Fatalf("provider failure leaked or had wrong status: %d %s", w.Code, w.Body.String())
	}
	var body map[string]string
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["code"] != "sms_provider_unavailable" || body["requestId"] != "request-for-sms-provider" || body["error"] == "" {
		t.Fatalf("unexpected provider error contract: %#v", body)
	}
}
