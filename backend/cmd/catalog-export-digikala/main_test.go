package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSourceID(t *testing.T) {
	for _, tc := range []struct {
		name  string
		input inputRecord
		want  string
	}{
		{"id", inputRecord{ProductID: "123"}, "123"},
		{"url", inputRecord{SourceURL: "https://www.digikala.com/product/dkp-456/example/"}, "456"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := sourceID(tc.input)
			if err != nil || got != tc.want {
				t.Fatalf("sourceID() = %q, %v; want %q", got, err, tc.want)
			}
		})
	}
	if _, err := sourceID(inputRecord{SourceURL: "https://example.com/product/dkp-1/"}); err == nil {
		t.Fatal("accepted non-Digikala URL")
	}
}

func TestFetchStopsOnNon200(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusForbidden) }))
	defer server.Close()
	x := exporter{client: server.Client(), endpoint: server.URL + "/v2/product/%s/", userAgent: "test"}
	if _, err := x.fetch(context.Background(), "1"); err == nil {
		t.Fatal("fetch accepted 403")
	}
}

func TestFetchReturnsJSON(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept") != "application/json" {
			t.Error("missing accept header")
		}
		_, _ = w.Write([]byte(`{"data":{"product":{"id":1}}}`))
	}))
	defer server.Close()
	x := exporter{client: server.Client(), endpoint: server.URL + "/v2/product/%s/", userAgent: "test"}
	if got, err := x.fetch(context.Background(), "1"); err != nil || string(got) == "" {
		t.Fatalf("fetch() = %s, %v", got, err)
	}
}
