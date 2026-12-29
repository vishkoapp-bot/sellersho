package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestMultiRoleRegistrationKeepsOneAccount(t *testing.T) {
	db := setupTestPostgresDB(t)
	defer db.Close()
	defer restoreContractsAfterTest(t, db)()
	setReviewedContractFixture(t, db, "seller", 2)
	setReviewedContractFixture(t, db, "supplier", 2)
	ctx := context.Background()
	caps := repository.NewCapabilityRepository(db)
	stores := repository.NewStoreRepository(db)
	suppliers := NewSupplierHandlers(repository.NewSupplierRepository(db), nil, false)
	jwt := auth.NewJWTService("multi-role-fixture")
	jwt.SetCapabilityReader(caps)
	storeHandler := func(w http.ResponseWriter, r *http.Request) {
		handleRegisterStore(w, r, r.Context(), stores)
	}

	for _, path := range [][]string{
		{"customer", "seller", "supplier"}, {"customer", "supplier", "seller"},
		{"seller", "supplier", "customer"}, {"seller", "customer", "supplier"},
		{"supplier", "seller", "customer"}, {"supplier", "customer", "seller"},
		{"warehouse_staff", "seller", "supplier", "customer"},
	} {
		t.Run(strings.Join(path, "_"), func(t *testing.T) {
			id := uuid.NewString()
			mobile := fmt.Sprintf("09%09d", time.Now().UnixNano()%1e9)
			if _, err := db.Exec(`INSERT INTO users (id,mobile,full_name,role,is_active) VALUES ($1,$2,'Original name',$3,TRUE)`, id, mobile, path[0]); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(`INSERT INTO user_capabilities (user_id,capability,source_type) VALUES ($1,$2,'test') ON CONFLICT DO NOTHING`, id, path[0]); err != nil {
				t.Fatal(err)
			}
			token, err := jwt.GenerateTokenWithCapabilities(id, mobile, "Original name", path[0], path[:1], time.Hour)
			if err != nil {
				t.Fatal(err)
			}
			invoke := func(handler http.HandlerFunc, body, bearer string) *httptest.ResponseRecorder {
				t.Helper()
				req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
				if bearer != "" {
					req.Header.Set("Authorization", "Bearer "+bearer)
				}
				rec := httptest.NewRecorder()
				handler(rec, req)
				return rec
			}
			for i, role := range path[1:] {
				var handler http.HandlerFunc
				var body string
				want := http.StatusCreated
				switch role {
				case "seller":
					handler = storeHandler
					body = fmt.Sprintf(`{"storeName":"Test store","slug":"store-%s","acceptedContractVersion":2}`, id[:8])
				case "supplier":
					handler = suppliers.HandleActivate
					body = `{"contact_person":"مالک نمونه","email":"owner@example.test","warehouse_city":"قم","company_name":"Test supplier","phone":"09199999999","accepted_contract_version":2}`
					denied := invoke(AuthMiddleware(jwt, handler), body, "")
					if denied.Code != http.StatusUnauthorized {
						t.Fatalf("anonymous activation: %d", denied.Code)
					}
					public := invoke(suppliers.HandleRegister, fmt.Sprintf(`{"contact_person":"مالک نمونه","email":"owner@example.test","warehouse_city":"قم","company_name":"Guest","phone":%q,"accepted_contract_version":2}`, mobile), "")
					if public.Code != http.StatusConflict {
						t.Fatalf("guest with existing mobile: %d %s", public.Code, public.Body)
					}
					stale := invoke(AuthMiddleware(jwt, handler), strings.Replace(body, ":2}", ":1}", 1), token)
					if stale.Code != http.StatusConflict {
						t.Fatalf("stale contract: %d %s", stale.Code, stale.Body)
					}
				case "customer":
					handler = handleActivateCustomer(caps)
					want = http.StatusOK
				}
				rec := invoke(AuthMiddleware(jwt, handler), body, token)
				if rec.Code != want {
					t.Fatalf("%s: got %d want %d: %s", role, rec.Code, want, rec.Body)
				}
				if role == "supplier" {
					retry := invoke(AuthMiddleware(jwt, handler), body, token)
					if retry.Code != want || retry.Body.String() != rec.Body.String() {
						t.Fatalf("supplier retry changed result: %d %s", retry.Code, retry.Body)
					}
				}
				current, err := caps.ListActive(ctx, id)
				if err != nil || len(current) != i+2 {
					t.Fatalf("capabilities after %s: %v %v", role, current, err)
				}
				for _, granted := range path[:i+2] {
					if !slices.Contains(current, granted) {
						t.Fatalf("missing %s after %s: %v", granted, role, current)
					}
					check := RequireCapabilities(jwt, granted)(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
					if status := invoke(check, "", token).Code; status != http.StatusNoContent {
						t.Fatalf("existing token cannot use %s: %d", granted, status)
					}
				}
			}
			var originalRole, originalName, originalMobile string
			if err := db.QueryRow(`SELECT role,full_name,mobile FROM users WHERE id=$1`, id).Scan(&originalRole, &originalName, &originalMobile); err != nil ||
				originalRole != path[0] || originalName != "Original name" || originalMobile != mobile {
				t.Fatalf("original identity changed: %q, %q, %q: %v", originalRole, originalName, originalMobile, err)
			}
			if err := caps.Revoke(ctx, id, "supplier"); err != nil {
				t.Fatal(err)
			}
			body := `{"contact_person":"مالک نمونه","email":"owner@example.test","warehouse_city":"قم","company_name":"Duplicate supplier","accepted_contract_version":2}`
			if rec := invoke(AuthMiddleware(jwt, suppliers.HandleActivate), body, token); rec.Code != http.StatusForbidden {
				t.Fatalf("revoked supplier could reapply: %d %s", rec.Code, rec.Body)
			}
			if _, err := db.Exec(`UPDATE users SET is_active=FALSE WHERE id=$1`, id); err != nil {
				t.Fatal(err)
			}
			if rec := invoke(AuthMiddleware(jwt, handleActivateCustomer(caps)), "", token); rec.Code != http.StatusForbidden {
				t.Fatalf("blocked account could activate shopping: %d %s", rec.Code, rec.Body)
			}
		})
	}
}
