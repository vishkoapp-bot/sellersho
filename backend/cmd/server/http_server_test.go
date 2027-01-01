package main

import (
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/observability"
)

func TestProductionSlowHeaderSocketDeadline(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := newHTTPServer("", http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("partial header reached handler") }))
	go server.Serve(listener)
	defer server.Close()
	conn, err := net.Dial("tcp", listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	start := time.Now()
	conn.SetDeadline(start.Add(6500 * time.Millisecond))
	if _, err = conn.Write([]byte("GET /api/live HTTP/1.1\r\nHost: fixture\r\nX-Slow: ")); err != nil {
		t.Fatal(err)
	}
	var b [1]byte
	_, err = conn.Read(b[:])
	elapsed := time.Since(start)
	if elapsed < 4*time.Second || elapsed > 6*time.Second {
		t.Fatal("slow header escaped production5s socket budget", elapsed, err)
	}
	if server.ReadTimeout != 65*time.Second || server.WriteTimeout != 70*time.Second || server.IdleTimeout != 60*time.Second || server.MaxHeaderBytes != 64<<10 {
		t.Fatal("production socket ceilings changed")
	}
}

func TestLimitAPIRequestBodyRejectsOversizedJSONBeforeHandler(t *testing.T) {
	called := false
	reg := observability.New()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/auth/otp/send", func(http.ResponseWriter, *http.Request) {
		called = true
	})
	handler := reg.HTTP(mux, limitAPIRequestBody(mux))
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/send", strings.NewReader(strings.Repeat("x", maxAPIRequestBytes+1)))
	req.Header.Set("Content-Type", "application/json")
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, req)
	if res.Code != http.StatusRequestEntityTooLarge || called {
		t.Fatalf("oversized JSON request reached handler or returned wrong status: code=%d called=%v", res.Code, called)
	}
	metrics := httptest.NewRecorder()
	reg.ServeHTTP(metrics, httptest.NewRequest("GET", "/metrics", nil))
	if !strings.Contains(metrics.Body.String(), `route="/api/v1/auth/otp/send",status="413"`) {
		t.Fatal("oversized request missing from route metrics")
	}
}

func TestLimitAPIRequestBodyKeepsMultipartUploadsUnchanged(t *testing.T) {
	called := false
	handler := limitAPIRequestBody(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		w.WriteHeader(http.StatusNoContent)
	}))
	req := httptest.NewRequest(http.MethodPost, "/api/v1/upload/product-image", strings.NewReader(strings.Repeat("x", maxAPIRequestBytes+1)))
	req.Header.Set("Content-Type", "multipart/form-data; boundary=fixture")
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, req)
	if res.Code != http.StatusNoContent || !called {
		t.Fatalf("multipart upload was unexpectedly rejected by global JSON limit: code=%d called=%v", res.Code, called)
	}
}

func TestLimitAPIRequestBodyCapsChunkedJSON(t *testing.T) {
	handler := limitAPIRequestBody(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		buf := make([]byte, maxAPIRequestBytes+1)
		if _, err := r.Body.Read(buf); err == nil {
			t.Error("chunked request body was not capped")
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/send", strings.NewReader(strings.Repeat("x", maxAPIRequestBytes+1)))
	req.ContentLength = -1
	req.Header.Set("Content-Type", "application/json")
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, req)
	if res.Code != http.StatusNoContent {
		t.Fatalf("chunked request reached unexpected response: code=%d", res.Code)
	}
}
