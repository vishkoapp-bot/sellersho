package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/drup/platform/internal/tapin"
)

func TestTapinPostBoxPreviewIsReadOnlyAndRedactsProviderErrors(t *testing.T) {
	const token = "JWT preview-secret-fixture"
	var requests atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		currentRequest := requests.Add(1)
		if r.Method != http.MethodPost || r.URL.Path != "/api/v2/public/order/post/packing-box/" {
			t.Errorf("unexpected provider request: %s %s", r.Method, r.URL.Path)
		}
		if r.Header.Get("Authorization") != token {
			t.Error("unexpected provider credentials")
		}
		if currentRequest == 1 {
			fmt.Fprint(w, `{"returns":{"status":200},"entries":{"list":[{"pk":14,"length":30,"width":20,"height":20,"title":"جعبه"}],"count":10,"page":1,"total_count":1}}`)
			return
		}
		fmt.Fprintf(w, `{"returns":{"status":332,"message":%q},"entries":{}}`, token)
	}))
	t.Cleanup(provider.Close)
	client := tapin.NewClient(provider.URL)
	call := func(method, shopID, configuredToken string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/api/v1/admin/settings/tapin-boxes/post-preview", nil)
		rec := httptest.NewRecorder()
		handleAdminTapinPostBoxes(rec, req, nil, client, shopID, configuredToken)
		return rec
	}
	if rec := call(http.MethodPut, "shop", token); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("PUT returned %d, want 405", rec.Code)
	}
	if rec := call(http.MethodGet, "shop", ""); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("partial config returned %d, want 503", rec.Code)
	}
	if count := requests.Load(); count != 0 {
		t.Fatalf("rejected requests reached provider: %d", count)
	}
	rec := call(http.MethodGet, "shop", token)
	var response struct {
		Success bool `json:"success"`
		Boxes   []struct {
			ID       int `json:"id"`
			LengthCm int `json:"lengthCm"`
		} `json:"boxes"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil || rec.Code != http.StatusOK ||
		!response.Success || len(response.Boxes) != 1 || response.Boxes[0].ID != 14 || response.Boxes[0].LengthCm != 30 {
		t.Fatalf("invalid preview response: status=%d payload=%+v error=%v", rec.Code, response, err)
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Error("live preview must not reuse a cached response")
	}
	rec = call(http.MethodGet, "shop", token)
	if rec.Code != http.StatusBadGateway || strings.Contains(rec.Body.String(), token) {
		t.Fatalf("provider rejection was not handled safely: HTTP %d", rec.Code)
	}
}
