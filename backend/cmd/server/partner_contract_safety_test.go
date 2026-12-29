package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/contentpolicy"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

// Descriptive, non-legal copy for tests on an isolated PostgreSQL database only.
const contractFixtureBody = "روی صفحهٔ مرور، نام کالا و تصویر آن کنار هم دیده می‌شوند. در سطر بعد نام شهر و شمارهٔ سفارش نمایش داده می‌شود."

func restoreContractsAfterTest(t *testing.T, db *sql.DB) func() {
	t.Helper()
	var seller, supplier string
	var sellerVersion, supplierVersion int
	var sellerDigest, supplierDigest sql.NullString
	if err := db.QueryRow(`SELECT seller_contract_text, seller_contract_version, seller_contract_approval_digest,
		supplier_contract_text, supplier_contract_version, supplier_contract_approval_digest FROM platform_settings WHERE id=1`).
		Scan(&seller, &sellerVersion, &sellerDigest, &supplier, &supplierVersion, &supplierDigest); err != nil {
		t.Fatal(err)
	}
	return func() {
		if _, err := db.Exec(`UPDATE platform_settings SET seller_contract_text=$1, seller_contract_version=$2,
			seller_contract_approval_digest=$3, supplier_contract_text=$4, supplier_contract_version=$5,
			supplier_contract_approval_digest=$6 WHERE id=1`, seller, sellerVersion, sellerDigest, supplier, supplierVersion, supplierDigest); err != nil {
			t.Error(err)
		}
	}
}

func setReviewedContractFixture(t *testing.T, db *sql.DB, party string, version int) {
	t.Helper()
	var query string
	switch party {
	case "seller":
		query = "UPDATE platform_settings SET seller_contract_text=$1, seller_contract_version=$2, seller_contract_approval_digest=$3 WHERE id=1"
	case "supplier":
		query = "UPDATE platform_settings SET supplier_contract_text=$1, supplier_contract_version=$2, supplier_contract_approval_digest=$3 WHERE id=1"
	default:
		t.Fatalf("unknown party %q", party)
	}
	if _, err := db.Exec(query, contractFixtureBody, version, contentpolicy.PartnerContractDigest(party, version, contractFixtureBody)); err != nil {
		t.Fatal(err)
	}
}

func contractRequest(t *testing.T, db *sql.DB, method, path string, body map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	encoded, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(method, "/api/v1/"+path, strings.NewReader(string(encoded)))
	rec := httptest.NewRecorder()
	switch path {
	case "platform/contracts":
		handleT01PlatformContracts(rec, r, db)
	case "admin/settings/contracts":
		handleT01AdminSettingsContracts(rec, r, db)
	case "admin/settings/supplier-contract":
		handleT01AdminSettingsSupplierContract(rec, r, db)
	default:
		t.Fatal("unexpected route")
	}
	return rec
}

func TestUnapprovedPartnerContractsCannotCreateOrRenewAccounts(t *testing.T) {
	db := setupTestPostgresDB(t)
	defer db.Close()
	defer restoreContractsAfterTest(t, db)()
	if _, err := db.Exec("UPDATE platform_settings SET seller_contract_text='test', seller_contract_version=3, supplier_contract_text='test',supplier_contract_version=3 WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	rec := contractRequest(t, db, http.MethodGet, "platform/contracts", nil)
	var payload map[string]any
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &payload) != nil {
		t.Fatal("could not read public contract status")
	}
	for _, party := range []string{"seller", "supplier"} {
		if payload[party+"ContractText"] != "" || payload[party+"ContractAvailable"] != false {
			t.Errorf("%s placeholder was published", party)
		}
	}
	supplier := NewSupplierHandlers(repository.NewSupplierRepository(db), nil, false)
	registration := func(version string, phone string) *httptest.ResponseRecorder {
		body := fmt.Sprintf(`{"contact_person":"مالک نمونه","email":"owner@example.test","warehouse_city":"قم","company_name":"Contract fixture","phone":%q%s}`, phone, version)
		rec := httptest.NewRecorder()
		supplier.HandleRegister(rec, httptest.NewRequest(http.MethodPost, "/api/v1/auth/supplier/register", strings.NewReader(body)))
		return rec
	}
	blocked := func(name string, result *httptest.ResponseRecorder) {
		t.Helper()
		var got struct{ Code string }
		if result.Code != http.StatusConflict || json.Unmarshal(result.Body.Bytes(), &got) != nil || got.Code != "contract_unavailable" {
			t.Errorf("%s did not reject unavailable agreement, HTTP %d code %q", name, result.Code, got.Code)
		}
	}
	blocked("signup", registration(`,"accepted_contract_version":3`, "09122110091"))
	var count int
	if err := db.QueryRow("SELECT count(*) FROM users WHERE mobile = '09122110091'").Scan(&count); err != nil || count != 0 {
		t.Errorf("blocked signup wrote %d users: %v", count, err)
	}

	id := uuid.NewString()
	supplierID, storeID := "sup-contract-"+id, "shop-"+id[:8]
	if _, err := db.Exec("INSERT INTO users(id, mobile, full_name, role) VALUES ($1,'09122110092','Contract fixture','supplier')", id); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO suppliers(id, owner_user_id, name, signed_contract_version) VALUES ($1,$2,'Contract fixture',2)", supplierID, id); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO stores(id,name,slug,owner_name,owner_user_id,signed_contract_version) VALUES ($1,$1,$1,'Contract fixture',$2,2)", storeID, id); err != nil {
		t.Fatal(err)
	}
	for name, handler := range map[string]http.HandlerFunc{"accept": supplier.HandleSupplierContractAccept, "reconfirm": supplier.HandleSupplierContractReconfirm} {
		r := httptest.NewRequest(http.MethodPost, "/api/v1/supplier/contract/"+name, strings.NewReader(`{"version":3}`))
		result := httptest.NewRecorder()
		handler(result, r.WithContext(context.WithValue(r.Context(), supplierIDKey, supplierID)))
		blocked(name, result)
	}
	repo := repository.NewStoreRepository(db)
	ctx := context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: id, Role: "seller"})
	save := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPut, "/api/v1/stores/"+storeID+"/settings", strings.NewReader(`{"signedContractVersion":3,"tagline":"changed"}`))
	handleSellerStore(save, req.WithContext(ctx), repo, nil, storeID, "settings", "")
	blocked("seller renewal", save)
	reg := httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/stores/register", strings.NewReader(`{"storeName":"Shop","slug":"no-contract-shop","acceptedContractVersion":3}`))
	handleRegisterStore(reg, req.WithContext(ctx), ctx, repo)
	blocked("seller creation", reg)
	omitted := httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/stores/register", strings.NewReader(`{"storeName":"Shop","slug":"no-consent-shop"}`))
	handleRegisterStore(omitted, req.WithContext(ctx), ctx, repo)
	if omitted.Code != http.StatusBadRequest {
		t.Errorf("store creation omitted acceptance, got HTTP %d", omitted.Code)
	}
	var signedSupplier, signedSeller int
	if err := db.QueryRow("SELECT s.signed_contract_version,st.signed_contract_version FROM suppliers s,stores st WHERE s.id=$1 AND st.id=$2", supplierID, storeID).Scan(&signedSupplier, &signedSeller); err != nil || signedSupplier != 2 || signedSeller != 2 {
		t.Errorf("historical acceptances changed: %d and %d, %v", signedSupplier, signedSeller, err)
	}
	if _, err := db.Exec("UPDATE platform_settings SET supplier_contract_version=2,supplier_contract_text=$1,supplier_contract_approval_digest=NULL WHERE id=1", contractFixtureBody); err != nil {
		t.Fatal(err)
	}
	if result := registration("", "09122110093"); result.Code != http.StatusBadRequest {
		t.Errorf("signup omitted acceptance, got HTTP %d", result.Code)
	}
	blocked("unreviewed nonempty text", registration(`,"accepted_contract_version":2`, "09122110094"))
}

func TestAdminRequiresReviewAndRejectsVersionOnlyContractChanges(t *testing.T) {
	db := setupTestPostgresDB(t)
	defer db.Close()
	defer restoreContractsAfterTest(t, db)()
	for _, party := range []string{"seller", "supplier"} {
		setReviewedContractFixture(t, db, party, 3)
		version := 3
		r := contractRequest(t, db, http.MethodPost, "admin/settings/contracts", map[string]any{"party": party, "expectedVersion": version, "text": contractFixtureBody})
		if r.Code != http.StatusBadRequest {
			t.Errorf("%s publication missing approval returned HTTP %d", party, r.Code)
		}
		for _, text := range []string{"test", "تست", "متن آزمایشی", "placeholder " + contractFixtureBody, "لورم ایپسوم " + contractFixtureBody} {
			r = contractRequest(t, db, http.MethodPost, "admin/settings/contracts", map[string]any{"party": party, "expectedVersion": version, "text": text, "approved": true})
			if r.Code != http.StatusBadRequest {
				t.Errorf("%s accepted placeholder, HTTP %d", party, r.Code)
			}
		}
	}
	for _, method := range []string{http.MethodPatch, http.MethodPut} {
		for _, path := range []string{"admin/settings/contracts", "admin/settings/supplier-contract"} {
			r := contractRequest(t, db, method, path, map[string]any{"supplierContractVersion": 77})
			if r.Code < 400 || r.Code >= 500 {
				t.Errorf("%s %s accepted a direct version change, HTTP %d", method, path, r.Code)
			}
		}
	}
}

func TestPartnerContractApprovalIsBoundToExactRevision(t *testing.T) {
	db := setupTestPostgresDB(t)
	defer db.Close()
	defer restoreContractsAfterTest(t, db)()
	setReviewedContractFixture(t, db, "supplier", 3)
	setReviewedContractFixture(t, db, "seller", 3)
	assertRead := func(seller, supplier bool) {
		t.Helper()
		rec := contractRequest(t, db, http.MethodGet, "platform/contracts", nil)
		var payload map[string]any
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &payload) != nil || len(payload) != 6 {
			t.Fatal("public response leaked extra fields or could not be read")
		}
		if payload["sellerContractAvailable"] != seller || payload["supplierContractAvailable"] != supplier {
			t.Fatalf("expected seller=%v supplier=%v; found seller=%v supplier=%v", seller, supplier, payload["sellerContractAvailable"], payload["supplierContractAvailable"])
		}
		if (payload["sellerContractText"] != "") != seller || (payload["supplierContractText"] != "") != supplier {
			t.Fatal("unpublished text leaked or available text missing")
		}
		legacy := contractRequest(t, db, http.MethodGet, "admin/settings/supplier-contract", nil)
		var status map[string]any
		if legacy.Code != http.StatusOK || json.Unmarshal(legacy.Body.Bytes(), &status) != nil ||
			status["supplierContractAvailable"] != supplier || status["supplierContractVersion"] != payload["supplierContractVersion"] {
			t.Error("legacy admin read disagrees with public availability")
		}
	}
	assertRead(true, true)
	if _, err := db.Exec("UPDATE platform_settings SET supplier_contract_text=supplier_contract_text||'!' WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	assertRead(true, false)
	// An admin may explicitly review the same saved content. A new revision
	// is mandatory so a historical signature cannot count as a new consent.
	rec := contractRequest(t, db, http.MethodPost, "admin/settings/contracts", map[string]any{
		"party": "supplier", "approved": true, "expectedVersion": 3, "text": contractFixtureBody + "!",
	})
	var saved struct {
		Version   int
		Available bool
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &saved) != nil || saved.Version != 4 || !saved.Available {
		t.Fatalf("same-text approval did not publish a fresh revision, HTTP %d", rec.Code)
	}
	assertRead(true, true)
	if _, err := db.Exec("UPDATE platform_settings SET seller_contract_version=4 WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	assertRead(false, true)
	if _, err := db.Exec("UPDATE platform_settings SET supplier_contract_text='test' WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	assertRead(false, false)
}

func TestPartnerContractApprovalMigrationRoundTrip(t *testing.T) {
	db := setupTestPostgresDB(t)
	defer db.Close()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	// Test rollback only against the connection's temporary table.
	if _, err := tx.Exec(`CREATE TEMP TABLE platform_settings (id integer PRIMARY KEY,supplier_contract_text text,seller_contract_text text);
		INSERT INTO platform_settings VALUES (1,'historical supplier text','historical seller text');
		SET LOCAL search_path TO pg_temp`); err != nil {
		t.Fatal(err)
	}
	for _, step := range []struct {
		direction string
		want      int
	}{{"up", 2}, {"up", 2}, {"down", 0}, {"up", 2}} {
		script, err := os.ReadFile("../../migrations/202612200001_partner_contract_approval." + step.direction + ".sql")
		if err != nil {
			t.Fatal(err)
		}
		started := time.Now()
		if _, err = tx.Exec(string(script)); err != nil {
			t.Fatal(err)
		}
		t.Logf("partner contract migration %s took %s", step.direction, time.Since(started))
		var count int
		if err := tx.QueryRow(`SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema()
			AND table_name = 'platform_settings' AND column_name IN ('supplier_contract_approval_digest','seller_contract_approval_digest')
			AND data_type = 'text' AND is_nullable = 'YES' AND column_default IS NULL`).Scan(&count); err != nil || count != step.want {
			t.Fatalf("migration %s has %d approval columns; expected %d: %v", step.direction, count, step.want, err)
		}
		var original bool
		if err := tx.QueryRow(`SELECT supplier_contract_text='historical supplier text' AND seller_contract_text='historical seller text'
			FROM platform_settings WHERE id=1`).Scan(&original); err != nil || !original {
			t.Fatal("migration altered existing text")
		}
		if step.direction == "up" {
			var blank bool
			if err := tx.QueryRow("SELECT seller_contract_approval_digest IS NULL AND supplier_contract_approval_digest IS NULL FROM platform_settings WHERE id=1").Scan(&blank); err != nil || !blank {
				t.Fatal("migration implicitly approved historical text")
			}
		}
	}
}
