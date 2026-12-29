package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/repository"
)

func TestAdminContractPublicationFeedsSupplierSignup(t *testing.T) {
	db := setupTestPostgresDB(t)
	defer db.Close()
	defer restoreContractsAfterTest(t, db)()
	setReviewedContractFixture(t, db, "seller", 2)
	setReviewedContractFixture(t, db, "supplier", 2)
	var sellerText, supplierText string
	var sellerVersion, supplierVersion int
	if err := db.QueryRow(`SELECT seller_contract_text, seller_contract_version, supplier_contract_text, supplier_contract_version
		FROM platform_settings WHERE id = 1`).Scan(&sellerText, &sellerVersion, &supplierText, &supplierVersion); err != nil {
		t.Fatal(err)
	}
	mobile := fmt.Sprintf("09%09d", time.Now().UnixNano()%1e9)
	publish := func(party string, expected int, terms string) *httptest.ResponseRecorder {
		t.Helper()
		body := fmt.Sprintf(`{"party":%q,"expectedVersion":%d,"text":%q,"approved":true}`, party, expected, terms)
		rec := httptest.NewRecorder()
		handleT01AdminSettingsContracts(rec, httptest.NewRequest(http.MethodPost, "/api/v1/admin/settings/contracts", strings.NewReader(body)), db)
		return rec
	}
	read := func(admin bool) map[string]any {
		t.Helper()
		rec := httptest.NewRecorder()
		if admin {
			handleT01AdminSettingsContracts(rec, httptest.NewRequest(http.MethodGet, "/api/v1/admin/settings/contracts", nil), db)
		} else {
			handleT01PlatformContracts(rec, httptest.NewRequest(http.MethodGet, "/api/v1/platform/contracts", nil), db)
		}
		var result map[string]any
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &result) != nil {
			t.Fatalf("read contracts returned %d: %s", rec.Code, rec.Body)
		}
		return result
	}
	if loaded := read(true); loaded["sellerContractText"] != sellerText || loaded["supplierContractText"] != supplierText {
		t.Fatalf("admin did not receive published contract text: %v", loaded)
	}
	const supplierTerms = "تأمین‌کننده " + contractFixtureBody
	const sellerTerms = "فروشنده " + contractFixtureBody
	if rec := publish("seller", sellerVersion, sellerTerms); rec.Code != http.StatusOK {
		t.Fatalf("seller publication returned %d: %s", rec.Code, rec.Body)
	}
	if rec := publish("supplier", supplierVersion, supplierTerms); rec.Code != http.StatusOK {
		t.Fatalf("supplier publication returned %d: %s", rec.Code, rec.Body)
	}
	if rec := publish("supplier", supplierVersion, supplierTerms); rec.Code != http.StatusOK {
		t.Fatalf("replay returned %d: %s", rec.Code, rec.Body)
	}
	if rec := publish("supplier", supplierVersion, "متن هم‌زمان "+contractFixtureBody); rec.Code != http.StatusConflict {
		t.Fatalf("stale publication returned %d: %s", rec.Code, rec.Body)
	}
	if rec := publish("supplier", supplierVersion+1, "   "); rec.Code != http.StatusBadRequest {
		t.Fatalf("empty publication returned %d: %s", rec.Code, rec.Body)
	}
	if loaded := read(false); loaded["sellerContractAvailable"] != true || loaded["supplierContractAvailable"] != true ||
		loaded["sellerContractText"] != sellerTerms || loaded["sellerContractVersion"] != float64(sellerVersion+1) ||
		loaded["supplierContractText"] != supplierTerms || loaded["supplierContractVersion"] != float64(supplierVersion+1) {
		t.Fatalf("public data did not match the two publications: %v", loaded)
	}
	handlers := NewSupplierHandlers(repository.NewSupplierRepository(db), nil, false)
	signup := func(version int) *httptest.ResponseRecorder {
		t.Helper()
		body := fmt.Sprintf(`{"contact_person":"مالک نمونه","email":"owner@example.test","warehouse_city":"قم","company_name":"Contract publication fixture","phone":%q,"accepted_contract_version":%d}`, mobile, version)
		rec := httptest.NewRecorder()
		handlers.HandleRegister(rec, httptest.NewRequest(http.MethodPost, "/api/v1/auth/supplier/register", strings.NewReader(body)))
		return rec
	}
	if rec := signup(supplierVersion); rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "contract_version_changed") {
		t.Fatalf("stale signup returned %d: %s", rec.Code, rec.Body)
	}
	if rec := signup(supplierVersion + 1); rec.Code != http.StatusCreated {
		t.Fatalf("current signup returned %d: %s", rec.Code, rec.Body)
	}
	var signedVersion int
	if err := db.QueryRow(`SELECT s.signed_contract_version FROM suppliers s JOIN users u ON u.id=s.owner_user_id WHERE u.mobile=$1`, mobile).Scan(&signedVersion); err != nil || signedVersion != supplierVersion+1 {
		t.Fatalf("stored acceptance was version %d: %v", signedVersion, err)
	}
	results := make(chan int, 2)
	for _, text := range []string{"پیشنهاد مدیر اول " + contractFixtureBody, "پیشنهاد مدیر دوم " + contractFixtureBody} {
		go func() { results <- publish("seller", sellerVersion+1, text).Code }()
	}
	first, second := <-results, <-results
	if (first != http.StatusOK || second != http.StatusConflict) && (first != http.StatusConflict || second != http.StatusOK) {
		t.Fatalf("concurrent publications returned %d and %d", first, second)
	}
	if published := read(false); published["sellerContractVersion"] != float64(sellerVersion+2) || published["supplierContractVersion"] != float64(supplierVersion+1) {
		t.Fatalf("publication counters did not remain isolated: %v", published)
	}
}
