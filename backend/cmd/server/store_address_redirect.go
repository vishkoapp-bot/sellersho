package main

import (
	"context"
	"net/http"
	"net/url"
	"strings"

	"github.com/drup/platform/internal/repository"
)

type storeAddressLookup interface {
	LookupStoreAddress(context.Context, string) (string, string, error)
}

// Only the frontend proxy calls this endpoint. A 404 tells it to serve
// the normal SPA document, including the usual unknown-store screen.
func handleStoreAddressRedirect(w http.ResponseWriter, r *http.Request, lookup storeAddressLookup) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeMethodNotAllowed(w)
		return
	}
	request, err := url.ParseRequestURI(r.Header.Get("X-Storefront-URI"))
	if err != nil || request.IsAbs() {
		http.NotFound(w, r)
		return
	}
	path, scoped := strings.CutPrefix(request.EscapedPath(), "/store/")
	address, suffix, nested := strings.Cut(path, "/")
	slug, err := url.PathUnescape(address)
	if !scoped || err != nil || slug == "" || len(slug) > 100 || strings.ContainsAny(slug, "/\\") {
		http.NotFound(w, r)
		return
	}
	_, current, err := lookup.LookupStoreAddress(r.Context(), slug)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if current == "" || strings.EqualFold(current, slug) {
		http.NotFound(w, r)
		return
	}
	canonical, err := repository.NormalizeStoreSlug(current)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	target := "/store/" + canonical
	if nested {
		target += "/" + suffix
	}
	if request.RawQuery != "" {
		target += "?" + request.RawQuery
	}
	// A store may restore an earlier name, so caches must recheck the alias.
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Location", target)
	w.WriteHeader(http.StatusTemporaryRedirect)
}
