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

func TestIPPanelDisabledUsesStablePersianResponse(t *testing.T) {
	for _, call := range []struct {
		name string
		url  string
		h    func(http.ResponseWriter, *http.Request)
	}{
		{"credit", "/api/v1/admin/sms/credit", func(w http.ResponseWriter, r *http.Request) { handleIPPanelCredit(w, r, nil) }},
		{"recipients", "/api/v1/admin/sms/report?bulk_id=fixture", func(w http.ResponseWriter, r *http.Request) { handleIPPanelRecipients(w, r, nil) }},
	} {
		t.Run(call.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			call.h(w, httptest.NewRequest(http.MethodGet, call.url, nil))
			if w.Code != http.StatusServiceUnavailable {
				t.Fatalf("disabled SMS status = %d, want %d: %s", w.Code, http.StatusServiceUnavailable, w.Body.String())
			}
			var body map[string]string
			if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if body["code"] != "sms_provider_disabled" || body["error"] == "" || strings.Contains(strings.ToLower(w.Body.String()), "ippanel") {
				t.Fatalf("disabled SMS response leaked provider detail: %#v", body)
			}
		})
	}
	w := httptest.NewRecorder()
	writeIPPanelDisabled(w)
	if w.Code != http.StatusServiceUnavailable || strings.Contains(strings.ToLower(w.Body.String()), "ippanel") {
		t.Fatalf("disabled test response leaked provider detail: %d %s", w.Code, w.Body.String())
	}
}
