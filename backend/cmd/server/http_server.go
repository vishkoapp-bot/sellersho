package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

const maxAPIRequestBytes = 1 << 20

// limitAPIRequestBody bounds every API request body except multipart uploads,
// whose individual handlers enforce their own image-specific limits. Keeping
// this at the HTTP boundary prevents an overlooked JSON endpoint from turning
// a large chunked request into an unbounded allocation.
func limitAPIRequestBody(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") && r.Body != nil &&
			!strings.HasPrefix(strings.ToLower(strings.TrimSpace(r.Header.Get("Content-Type"))), "multipart/") {
			if r.ContentLength > maxAPIRequestBytes {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusRequestEntityTooLarge)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "Request body is too large"})
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, maxAPIRequestBytes)
		}
		next.ServeHTTP(w, r)
	})
}

// Keep socket/header ceilings independent of handler and shutdown contexts.
func newHTTPServer(addr string, handler http.Handler) *http.Server {
	return &http.Server{Addr: addr, Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 65 * time.Second, WriteTimeout: 70 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 64 << 10}
}
