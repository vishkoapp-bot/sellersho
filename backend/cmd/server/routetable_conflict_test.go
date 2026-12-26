package main

import (
	"net/http"
	"os"
	"regexp"
	"strings"
	"testing"
)

// TestRouteTableNoConflicts guards the FULL route table registered at
// boot. Handler-level suites boot only their own handler subsets, so a
// Go 1.22+ ServeMux pattern conflict is invisible to them — and it is
// fatal: ServeMux panics at registration time when a new pattern
// overlaps an already-registered one and neither is more specific. That
// exact failure shipped once: the gap-11 route
// "/api/v1/admin/products/{productId}/price-exception" conflicted with the
// pre-existing subtree "/api/v1/admin/products/approve/" and the binary
// crash-looped on boot (both patterns match
// "/api/v1/admin/products/approve/price-exception").
//
// Registration is NOT confined to main.go: helper registrars in sibling
// files of this package (partner_campaign.go, partner_growth.go,
// seller_setup_signals.go, …) register on the same mux, so scanning only
// main.go left those patterns outside the gate. The test therefore parses
// the pattern literals out of EVERY non-test .go file in this package
// (every mux.Handle / mux.HandleFunc call in this codebase takes a string
// literal as its first argument; the per-file count assertion below fails
// loudly if that ever stops being true) and registers them all into one
// fresh ServeMux with panic recovery per pattern so one run reports EVERY
// conflict, not just the first. Files are scanned in directory order, not
// boot order — a conflicting pair panics whichever of the two registers
// second, so order does not affect what this gate catches.
func TestRouteTableNoConflicts(t *testing.T) {
	callRe := regexp.MustCompile(`mux\.Handle(?:Func)?\(`)
	litRe := regexp.MustCompile(`mux\.Handle(?:Func)?\(\s*"([^"]+)"`)

	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatalf("read package dir: %v", err)
	}
	type routePattern struct{ file, pattern string }
	var routes []routePattern
	filesWithRoutes := make(map[string]bool)
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
			continue
		}
		src, err := os.ReadFile(name)
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		calls := callRe.FindAllIndex(src, -1)
		matches := litRe.FindAllSubmatch(src, -1)
		if len(calls) != len(matches) {
			t.Fatalf("route extraction drift: %s has %d mux.Handle* calls but only %d take a string-literal pattern; extend this extractor before trusting it", name, len(calls), len(matches))
		}
		if len(matches) > 0 {
			filesWithRoutes[name] = true
		}
		for _, m := range matches {
			routes = append(routes, routePattern{file: name, pattern: string(m[1])})
		}
	}
	// The gate is blind if a known registrar file drops out of the scan
	// (renamed, moved, patterns made non-literal) — fail loudly instead.
	for _, want := range []string{"main.go", "seller_setup_signals.go"} {
		if !filesWithRoutes[want] {
			t.Fatalf("route extraction sanity: no patterns extracted from %s; that file registers routes at boot, so the scan is broken", want)
		}
	}
	if len(routes) < 300 {
		t.Fatalf("route extraction sanity: only %d patterns found; the real table has 350+, so extraction is broken", len(routes))
	}

	mux := http.NewServeMux()
	noop := func(w http.ResponseWriter, r *http.Request) {}
	seen := make(map[string]bool, len(routes))
	for _, route := range routes {
		pattern := route.pattern
		if seen[pattern] {
			t.Errorf("duplicate route pattern %q registered in %s", pattern, route.file)
			continue
		}
		seen[pattern] = true
		func() {
			defer func() {
				if r := recover(); r != nil {
					t.Errorf("route pattern %q (in %s) conflicts with an earlier registration: %v", pattern, route.file, r)
				}
			}()
			mux.HandleFunc(pattern, noop)
		}()
	}

	for _, path := range []string{
		"/api/v1/seller/profile", "/api/v1/seller/domain-target", "/api/v1/seller/store/upload-image",
		"/api/v1/public/store-trust", "/api/v1/admin/store-trust", "/api/v1/seller/store-trust",
		"/api/v1/store-reviews", "/api/v1/customer/reviews/{id}/report", "/api/v1/admin/review-blocks",
		"/api/v1/seller/reviews", "/api/v1/seller/reviews/{id}",
		// Registered in seller_setup_signals.go, not main.go — pinned here
		// so the multi-file scan above cannot silently lose them.
		"/api/v1/seller/stores/{slug}/setup-signals", "/api/v1/seller/stores/{slug}/link-shared",
	} {
		if !seen[path] {
			t.Errorf("seller route absent from the release contract: %s", path)
		}
	}

	const pendingPayment = "/api/v1/admin/orders/pending-payment"
	const adminOrderList = "/api/v1/admin/orders"
	const adminOrders = "/api/v1/admin/orders/"
	const adminSpncx = "/api/v1/admin/spncx/"
	const reconciliation = "/api/v1/admin/inventory/reconciliation"
	for _, pattern := range []string{adminSpncx, reconciliation} {
		if !seen[pattern] {
			t.Errorf("missing admin route registration %q", pattern)
		}
	}
	for _, tc := range []struct{ method, path, wantPattern string }{
		{http.MethodGet, adminOrderList, adminOrderList},
		{http.MethodGet, pendingPayment, pendingPayment},
		{http.MethodPost, adminOrders + "fixture/retry-capture", adminOrders},
		{http.MethodPost, adminSpncx + "backfill", adminSpncx},
		{http.MethodGet, adminSpncx + "backfill/status", adminSpncx},
		{http.MethodPost, adminSpncx + "backfill/rollback", adminSpncx},
		{http.MethodPost, adminSpncx + "backfill/excess-decision", adminSpncx},
		{http.MethodGet, reconciliation, reconciliation},
	} {
		req, err := http.NewRequest(tc.method, tc.path, nil)
		if err != nil {
			t.Fatal(err)
		}
		if _, pattern := mux.Handler(req); pattern != tc.wantPattern {
			t.Errorf("%s %s resolves to %q, want %q", tc.method, tc.path, pattern, tc.wantPattern)
		}
	}
}

// TestManualDispatchOrderingInvariants extends the route-table gate
// to the manual sub-path dispatch inside single mux patterns, which
// TestRouteTableNoConflicts cannot see (2026-11-13, variants P0/P1/P2
// critic finding 8). Those branches are plain if-chains on the URL
// suffix/shape, so they cannot be registered in a ServeMux — but the
// two failure classes that matter there are statically checkable:
//   - ORDER: a variant-scoped branch must precede the product-level
//     branch that would otherwise swallow the same suffix (a variant
//     images path also ends in "/images"); the check is the source
//     order of the two handler calls inside the
//     /api/v1/supplier/products/ block.
//   - DISJOINTNESS: the seller visibility branch (6 parts) and the
//     default-variant branch (4 parts) match on different part
//     counts, so no path can match both; likewise the variant DELETE
//     (5 parts, "variants"/"images") vs the product DELETE (3 parts,
//     "images").
//
// The assertions are source-position checks on main.go and fail
// loudly (like the extraction count above) if a refactor moves or
// renames a branch, so a human re-verifies the dispatch instead of
// the gate silently going blind. They do NOT execute the dispatch —
// a live boot test against real PG+Redis is still required before
// deploy (Nov 5 rule).
func TestManualDispatchOrderingInvariants(t *testing.T) {
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatalf("read main.go: %v", err)
	}
	text := string(src)
	index := func(marker string) int {
		i := strings.Index(text, marker)
		if i < 0 {
			t.Fatalf("manual-dispatch marker %q not found in main.go; the dispatch was refactored — update this gate, do not delete it", marker)
		}
		return i
	}
	// Supplier block: every variant branch must precede its
	// product-level sibling. Markers include the call-site "(w, r,"
	// so a COMMENT that merely names the product handler (e.g. the
	// P0 ordering comment above the variant branch) cannot satisfy
	// — or break — the position check; bare handler names are not
	// unique in main.go.
	variantFirst := [][2]string{
		{"HandleReorderVariantImages(w, r,", "HandleReorderProductImages(w, r,"},
		{"HandleGetVariantImages(w, r,", "HandleGetProductImages(w, r,"},
		{"HandleUploadVariantImages(w, r,", "HandleUploadProductImages(w, r,"},
		{"HandleDeleteVariantImage(w, r,", "HandleDeleteProductImage(w, r,"},
	}
	for _, pair := range variantFirst {
		if index(pair[0]) > index(pair[1]) {
			t.Errorf("manual dispatch order: %s must precede %s in main.go (the variant branch would otherwise be swallowed by the product branch)", pair[0], pair[1])
		}
	}
	// Seller block: the two branches must exist with different part
	// counts (disjoint shapes). Scoped to the
	// /api/v1/seller/stores/ block so identically-shaped branches in
	// other blocks cannot satisfy the check by accident.
	sellerMarker := `mux.HandleFunc("/api/v1/seller/stores/",`
	sellerStart := index(sellerMarker)
	sellerRest := text[sellerStart+len(sellerMarker):]
	sellerEnd := strings.Index(sellerRest, "mux.HandleFunc(")
	if sellerEnd < 0 {
		t.Fatal("seller stores block has no following mux.HandleFunc; cannot scope the disjointness check")
	}
	seller := sellerRest[:sellerEnd]
	for _, want := range []string{
		`len(parts) == 6 && parts[1] == "products" && parts[3] == "variants" && parts[5] == "visibility"`,
		`len(parts) == 4 && parts[1] == "products" && parts[3] == "default-variant"`,
	} {
		if !strings.Contains(seller, want) {
			t.Errorf("seller stores dispatch is missing branch %q (visibility and default-variant must match on disjoint part counts)", want)
		}
	}
	// Item 6 (2026-11-13): admin-suppliers block. The GET-single
	// branch matches a bare segment (no "/" in sub) while the four
	// POST branches match suffixed paths, so no path can match both —
	// but the GET branch must stay AFTER the POST branches, or a
	// POST .../<id>/approve could never reach its branch if the
	// shapes ever overlapped. Scoped to the
	// /api/v1/admin/suppliers/ block like the seller check above.
	suppliersMarker := `mux.HandleFunc("/api/v1/admin/suppliers/",`
	suppliersStart := index(suppliersMarker)
	suppliersRest := text[suppliersStart+len(suppliersMarker):]
	suppliersEnd := strings.Index(suppliersRest, "mux.HandleFunc(")
	if suppliersEnd < 0 {
		t.Fatal("admin suppliers block has no following mux.HandleFunc; cannot scope the disjointness check")
	}
	suppliers := suppliersRest[:suppliersEnd]
	if !strings.Contains(suppliers, `r.Method == http.MethodGet && sub != "" && !strings.Contains(sub, "/")`) {
		t.Errorf("admin suppliers dispatch is missing the GET-single bare-segment guard (the detail branch must only match a segment with no '/')")
	}
	if index("HandleAdminSupplierDetail(w, r, sub)") < index("HandleAdminSupplierReactivate(w, r,") {
		t.Errorf("manual dispatch order: HandleAdminSupplierDetail must come AFTER the POST action branches in main.go (the GET-single branch must not precede them)")
	}
}
