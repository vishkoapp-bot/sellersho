package main

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/drup/platform/internal/testdb"
)

func TestPublicCatalogEncodingNegotiation(t *testing.T) {
	for _, tc := range []struct {
		accept string
		want   bool
	}{
		{"", false}, {"br, deflate", false}, {"gzip;q=0, *", false}, {"gzip;q=invalid", false},
		{"gzip2", false}, {"br, GZip; q=0.5", true}, {"gzip, deflate, br, zstd", true},
	} {
		h := http.Header{}
		h.Set("Accept-Encoding", tc.accept)
		if acceptsCatalogGzip(h) != tc.want {
			t.Errorf("unexpected negotiation for %q", tc.accept)
		}
	}
	r := httptest.NewRequest("GET", "/api/v1/products", nil)
	r.Header.Set("Accept-Encoding", "gzip")
	w := httptest.NewRecorder()
	writePublicCatalogBytes(w, r, []byte("{}"))
	if w.Header().Get("Content-Encoding") != "" || w.Body.String() != "{}" {
		t.Error("small response changed")
	}
}

func TestPublicCatalogEncodingCache(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	calls := 0
	value := strings.Repeat("product", 500)
	h := newPublicCatalogCache(db).wrap(func(w http.ResponseWriter, r *http.Request) {
		calls++
		writeCatalogResponse(w, value, true)
	})
	for _, tc := range []struct {
		accept, private string
		compressed      bool
		wantCalls       int
	}{
		{"gzip", "", true, 1},
		{"identity", "", false, 1},
		{"gzip;q=1", "", true, 1},
		{"gzip", "Cookie", false, 2},
		{"gzip", "Authorization", false, 3},
	} {
		w := httptest.NewRecorder()
		w.Header().Set("Vary", "Origin")
		r := httptest.NewRequest("GET", "/api/v1/products", nil)
		r.Header.Set("Accept-Encoding", tc.accept)
		if tc.private != "" {
			r.Header.Set(tc.private, "private")
		}
		h(w, r)
		if calls != tc.wantCalls || w.Code != 200 || (w.Header().Get("Content-Encoding") == "gzip") != tc.compressed {
			t.Fatalf("unexpected response for %+v, calls=%d", tc, calls)
		}
		if tc.private == "" && strings.Join(w.Header().Values("Vary"), ",") != "Origin,Accept-Encoding" {
			t.Fatal("missing cache variation")
		}
		var body io.Reader = w.Body
		if tc.compressed {
			if w.Body.Len() >= len(value) {
				t.Fatal("expected a smaller response")
			}
			z, err := gzip.NewReader(body)
			if err != nil {
				t.Fatal(err)
			}
			defer z.Close()
			body = z
		}
		b, err := io.ReadAll(body)
		if err != nil || string(b) != "\""+value+"\"\n" {
			t.Fatal("catalog JSON changed")
		}
	}
}
