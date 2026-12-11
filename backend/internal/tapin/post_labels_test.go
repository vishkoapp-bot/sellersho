package tapin

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

func TestPostOrderLabelsUsesOfficialContractAndRawJWT(t *testing.T) {
	var gotPath, gotAuthorization string
	var gotPayload map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotAuthorization = r.Header.Get("Authorization")
		body, _ := io.ReadAll(r.Body)
		if err := json.Unmarshal(body, &gotPayload); err != nil {
			t.Fatalf("decode label request: %v", err)
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("<!doctype html><html><body>label</body></html>"))
	}))
	defer server.Close()

	status, contentType, body, err := NewClient(server.URL).PostOrderLabels(
		context.Background(), "jwt fixture-token", "shop-42", []string{"provider-order-1", "provider-order-2"},
	)
	if err != nil {
		t.Fatalf("PostOrderLabels: %v", err)
	}
	if status != http.StatusOK || contentType != "text/html; charset=utf-8" || string(body) != "<!doctype html><html><body>label</body></html>" {
		t.Fatalf("response = %d/%q/%q", status, contentType, body)
	}
	if gotPath != "/api/v2/public/order/post/detail/label/" {
		t.Fatalf("path = %q", gotPath)
	}
	if gotAuthorization != "jwt fixture-token" {
		t.Fatalf("authorization = %q, want raw JWT scheme", gotAuthorization)
	}
	if gotPayload["shop_id"] != "shop-42" {
		t.Fatalf("shop_id = %#v", gotPayload["shop_id"])
	}
	orders, ok := gotPayload["orders"].([]any)
	if !ok || !reflect.DeepEqual(orders, []any{"provider-order-1", "provider-order-2"}) {
		t.Fatalf("orders = %#v", gotPayload["orders"])
	}
}
