package tapin

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPostQuoteContract(t *testing.T) {
	for _, tc := range []struct {
		response string
		pass     bool
	}{
		{`{"returns":{"status":200},"entries":{"total_price":1714240.0,"total_weight":1400}}`, true},
		{`{"returns":{"status":200},"entries":{"total_price":1714240,"total_weight":1300}}`, false},
		{`{"returns":{"status":200},"entries":{"total_price":0,"total_weight":1400}}`, false},
		{`{"returns":{"status":200},"entries":{"total_price":1.2,"total_weight":1400}}`, false},
		{`{"returns":{"status":200},"entries":{"total_send_price":1714240,"total_weight":1400}}`, false},
		{`{"returns":{"status":30129}}`, false},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "jwt demo" || !strings.HasSuffix(r.URL.Path, "/post/check-price/") {
				t.Error("wrong contract")
			}
			w.Write([]byte(tc.response))
		}))
		got, err := NewClient(srv.URL).PostCheckPrice(context.Background(), "jwt demo", PostQuoteRequest{Products: []PostProduct{{Count: 2, Weight: 650}}, Packaging: 100})
		srv.Close()
		if (err == nil) != tc.pass || tc.pass && got != 1714240 {
			t.Fatal(got, err)
		}
	}
}
