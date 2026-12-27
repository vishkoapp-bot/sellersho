package main

import (
	"context"
	"github.com/drup/platform/internal/tapin"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPlatformTapin(t *testing.T) {
	rp := tapinTestSetup(t)
	mock := newTapinMock(t)
	cipher, err := tapin.NewTokenCipher(strings.Repeat("x", 32))
	if err != nil {
		t.Fatal(err)
	}
	repo := rp.tapinRepo.WithTokenCipher(cipher)
	call := func(method, body string, status int, want string) {
		t.Helper()
		w := httptest.NewRecorder()
		handlePlatformTapin(w, httptest.NewRequest(method, "/", strings.NewReader(body)), repo, newTapinClient(), "", "")
		if w.Code != status || !strings.Contains(w.Body.String(), want) || strings.Contains(w.Body.String(), "fixture-post-token") || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s unexpected response status %d", method, w.Code)
		}
	}
	const pair = `{"shopId":"central","token":"jwt fixture-post-token"}`
	call("GET", "", 200, `"configured":false`)
	call("POST", pair, 200, `"saved":false`)
	call("GET", "", 200, `"configured":false`)
	mock.setMode("/options/", "30129")
	call("PUT", pair, 200, `"tipax":false`)
	call("GET", "", 200, `"configured":true`)
	call("POST", "{}", 200, `"boxes":1`)
	call("PUT", `{"shopId":"replacement"}`, 400, "error")
	mock.setMode("/packing-box/", "echo-credentials")
	call("PUT", strings.Replace(pair, "central", "bad", 1), 502, "error")
	var stored string
	if err := rp.db.QueryRow("SELECT tapin_platform_token FROM platform_settings WHERE id=1").Scan(&stored); err != nil || strings.Contains(stored, "fixture-post-token") {
		t.Fatal("expected ciphertext")
	}
	shop, token, err := repo.GetPlatformPostCatalogueCredentials(context.Background())
	if err != nil || shop != "central" || token != "jwt fixture-post-token" || len(mock.calls("/register/")) != 0 {
		t.Fatal("unexpected credential or registration")
	}
}
