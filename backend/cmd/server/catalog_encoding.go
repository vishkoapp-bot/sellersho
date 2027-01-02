package main

import (
	"compress/gzip"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
)

var catalogGzipWriters = sync.Pool{New: func() any {
	w, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
	return w
}}

// Only use gzip when explicitly accepted. A wildcard alone keeps the
// default identity response, including for proxies and older clients.
func acceptsCatalogGzip(h http.Header) bool {
	for _, line := range h.Values("Accept-Encoding") {
		for _, part := range strings.Split(line, ",") {
			name, param, hasParam := strings.Cut(part, ";")
			if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
				continue
			}
			if !hasParam {
				return true
			}
			key, value, ok := strings.Cut(param, "=")
			q, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
			return ok && strings.EqualFold(strings.TrimSpace(key), "q") && err == nil && q > 0 && q <= 1
		}
	}
	return false
}

// Compress only complete anonymous catalog responses, after cache lookup.
// The shared cache and search analytics always see the same unencoded JSON.
func writePublicCatalogBytes(w http.ResponseWriter, req *http.Request, body []byte) {
	h := w.Header()
	h.Add("Vary", "Accept-Encoding")
	if len(body) < 1024 || h.Get("Content-Encoding") != "" || !acceptsCatalogGzip(req.Header) {
		_, _ = w.Write(body)
		return
	}
	h.Del("Content-Length")
	h.Set("Content-Type", "application/json")
	h.Set("Content-Encoding", "gzip")
	zw := catalogGzipWriters.Get().(*gzip.Writer)
	zw.Reset(w)
	_, _ = zw.Write(body)
	_ = zw.Close()
	zw.Reset(io.Discard)
	catalogGzipWriters.Put(zw)
}
