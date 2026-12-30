package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/accesspolicy"
	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

// Opt in with SELLERSHO_REQUEST_BROWSER=1 in a disposable, migrated database.
// The test browser only has access to this loopback HTTP server. Session issuance
// replaces external sign-in. All authenticated reads, writes and reviews use
// the application handlers, capability refresh and PostgreSQL repositories.
func TestRequestCenterBrowser(t *testing.T) {
	if os.Getenv("SELLERSHO_REQUEST_BROWSER") != "1" {
		t.Skip("opt in to isolated browser journey")
	}
	db := adminDecisionsDB(t)
	store := repository.NewStoreRepository(db)
	admin := repository.NewAdminRepository(db)
	jwt := auth.NewJWTService(uuid.NewString())
	jwt.SetCapabilityReader(repository.NewCapabilityRepository(db))
	jwt.SetSessionRevocations(&sessionRevocationFixture{entries: make(map[string]time.Time)})
	session := func(mobile, role string) (string, string) {
		t.Helper()
		var id string
		if err := db.QueryRow(`INSERT INTO users(mobile,full_name,role,is_active) VALUES ($1,'Fixture','customer',true) ON CONFLICT(mobile) DO UPDATE SET is_active=true RETURNING id`, mobile).Scan(&id); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO user_capabilities(user_id,capability,source_type) VALUES ($1,$2,'test') ON CONFLICT(user_id,capability) DO NOTHING`, id, role); err != nil {
			t.Fatal(err)
		}
		token, err := jwt.GenerateTokenWithCapabilities(id, mobile, "Fixture", role, []string{role}, time.Minute*5)
		if err != nil {
			t.Fatal(err)
		}
		return id, token
	}
	mobile := fmt.Sprintf("0900%07d", uuid.New().ID()%1e7)
	owner, seller := session(mobile, "seller")
	_, again := session(mobile, "seller")
	_, other := session(fmt.Sprintf("0900%07d", uuid.New().ID()%1e7), "seller")
	reviewer, super := session(accesspolicy.SuperAdminMobiles()[0], "super_admin")
	slug := "web-" + uuid.NewString()[:8]
	if _, err := db.Exec(`INSERT INTO stores(id,name,slug,owner_name,owner_user_id) VALUES ($1,'نام قبلی',$1,'Fixture',$2)`, slug, owner); err != nil {
		t.Fatal(err)
	}
	defer db.Exec(`DELETE FROM stores WHERE id=$1`, slug)
	defer db.Exec(`DELETE FROM pending_approvals WHERE target_id=$1`, slug)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, `<!doctype html><html lang="fa" dir="rtl"><div id="root"></div></html>`)
	})
	mux.HandleFunc("/api/v1/stores/"+slug+"/change-requests", RequireRoles(jwt, "seller")(func(w http.ResponseWriter, r *http.Request) {
		handleSellerStore(w, r, store, nil, slug, "change-requests", "")
	}))
	mux.HandleFunc("POST /api/v1/session/logout", handleSessionLogout(jwt))
	mux.HandleFunc("GET /api/v1/admin/approvals", RequireRoles(jwt, "admin")(func(w http.ResponseWriter, r *http.Request) {
		handleGetApprovals(w, r, r.Context(), admin)
	}))
	mux.HandleFunc("POST /api/v1/admin/approvals/{id}/review", RequireRoles(jwt, "admin")(func(w http.ResponseWriter, r *http.Request) {
		handleReviewApproval(w, r, r.Context(), r.PathValue("id"), admin, repository.NewSupplierRepository(db))
	}))
	mux.HandleFunc("GET /api/v1/seller/notifications", RequireRoles(jwt, "seller")(func(w http.ResponseWriter, r *http.Request) { handleSellerNotifications(w, r, db) }))
	mux.HandleFunc("GET /api/v1/admin/notifications", RequireRoles(jwt, "admin")(func(w http.ResponseWriter, r *http.Request) { handleAdminNotifications(w, r, db) }))
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, r)
		if rec.Code >= 500 && r.Context().Err() == nil {
			t.Errorf("unexpected server failure on %s (%d)", r.Pattern, rec.Code)
		}
		for k, v := range rec.Header() {
			w.Header()[k] = v
		}
		w.WriteHeader(rec.Code)
		_, _ = w.Write(rec.Body.Bytes())
	}))
	defer server.Close()
	input, _ := json.Marshal(map[string]string{"origin": server.URL, "slug": slug, "seller": seller, "again": again, "other": other, "admin": super})
	cmd := exec.Command("node", "scripts/fixtures/catalog/request-center-e2e.mjs")
	cmd.Dir = "../../.."
	cmd.Stdin = bytes.NewReader(input)
	// No bearer token, response, user identifier or request bodies in test output.
	output, err := cmd.Output()
	if err != nil {
		step := strings.TrimSpace(string(output))
		if len(step) > 80 || strings.ContainsAny(step, "/.:") {
			step = "browser"
		}
		t.Fatalf("journey failed at %s (%v)", step, err)
	}
	var requests, reviewNotices, resultNotices int
	err = db.QueryRow(`SELECT count(*),count(*) FILTER (WHERE EXISTS (SELECT 1 FROM notification_outbox n WHERE n.payload->>'approval_id'=a.id AND n.recipient_user_id=$2 AND n.kind='store_change_requested')),
 count(*) FILTER (WHERE EXISTS (SELECT 1 FROM notification_outbox n WHERE n.payload->>'approval_id'=a.id AND n.recipient_user_id=$3 AND n.kind='store_change_approved'))
 FROM pending_approvals a JOIN stores s ON s.id=a.target_id WHERE a.target_id=$1 AND a.status='approved' AND s.name='نام تازه'`, slug, reviewer, owner).Scan(&requests, &reviewNotices, &resultNotices)
	if err != nil || requests != 1 || reviewNotices != 1 || resultNotices != 1 {
		t.Fatal("unexpected committed request or notifications", requests, reviewNotices, resultNotices, err)
	}
}
