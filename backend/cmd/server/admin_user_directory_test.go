package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/accesspolicy"
	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

const directoryRoute = "/api/v1/admin/user-directory"

func directoryRequest(handler http.Handler, method, path, body, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, req)
	return response
}

func TestAdminUserDirectoryRequiresSuperAdmin(t *testing.T) {
	jwt := auth.NewJWTService("isolated-user-directory-test-signing-key")
	handler := RequireCapabilities(jwt, "super_admin")(handleAdminUserDirectory(nil))
	for _, role := range []string{"", "customer", "supplier", "seller", "admin", "warehouse_staff", "support_specialist", "finance_specialist", "logistics_specialist"} {
		var token string
		want := http.StatusUnauthorized
		if role != "" {
			var err error
			token, err = jwt.GenerateTokenWithCapabilities(uuid.NewString(), "09010000000", "Fixture", role, []string{role}, time.Hour)
			if err != nil {
				t.Fatal(err)
			}
			want = http.StatusForbidden
		}
		for _, endpoint := range []struct{ method, path string }{
			{http.MethodPost, directoryRoute}, {http.MethodGet, directoryRoute + "/" + uuid.NewString()},
		} {
			if response := directoryRequest(handler, endpoint.method, endpoint.path, `{}`, token); response.Code != want {
				t.Fatalf("%s role %q: status %d, want %d", endpoint.method, role, response.Code, want)
			}
		}
	}
}

func TestAdminUserDirectoryReadsSignupsAndAllPages(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	defer restoreContractsAfterTest(t, db)()
	setReviewedContractFixture(t, db, "seller", 4)
	setReviewedContractFixture(t, db, "supplier", 4)
	prefix := fmt.Sprintf("09%05d", time.Now().UnixNano()%100000)
	slug := "directory-" + uuid.NewString()[:8]
	marker := "directory fixture " + slug
	sellerMobile, supplierMobile := prefix+"1501", prefix+"1502"
	defer func() {
		for _, statement := range []struct{ query, arg string }{
			{`DELETE FROM stores WHERE slug = $1`, slug},
			{`DELETE FROM suppliers WHERE owner_user_id=(SELECT id FROM users WHERE mobile=$1)`, supplierMobile},
			{`DELETE FROM users WHERE left(mobile, 7)=$1 AND (full_name=$2 OR right(mobile,4) IN ('1501','1502'))`, prefix},
		} {
			args := []any{statement.arg}
			if strings.Contains(statement.query, "$2") {
				args = append(args, marker)
			}
			if _, err := db.Exec(statement.query, args...); err != nil {
				t.Error(err)
			}
		}
	}()

	ctx := context.Background()
	// This is the same account upsert used by OTP verification for a new customer.
	owner, err := repository.NewUserRepository(db).UpsertUser(ctx, sellerMobile, "", "customer")
	if err != nil {
		t.Fatal(err)
	}
	repo := repository.NewAdminRepository(db)
	jwt := auth.NewJWTService("isolated-user-directory-test-signing-key")
	token, err := jwt.GenerateTokenWithCapabilities(uuid.NewString(), accesspolicy.SuperAdminMobiles()[0], "Fixture admin", "super_admin", []string{"super_admin"}, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	handler := RequireCapabilities(jwt, "super_admin")(handleAdminUserDirectory(repo))
	list := func(query, body string) repository.AdminDirectoryPage {
		t.Helper()
		response := directoryRequest(handler, http.MethodPost, directoryRoute+query, body, token)
		var page repository.AdminDirectoryPage
		if response.Code != http.StatusOK || response.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(response.Body.Bytes(), &page) != nil {
			t.Fatalf("list failed: %d %s", response.Code, response.Body)
		}
		return page
	}
	if page := list("", fmt.Sprintf(`{"search":%q,"role":"customer"}`, sellerMobile)); len(page.Items) != 1 || page.Items[0].ID != owner.ID || page.Items[0].FullName != "" {
		t.Fatalf("new customer not listed with its actual profile: %+v", page.Items)
	}

	sellerBody := fmt.Sprintf(`{"storeName":"ویترین کیان","ownerName":"مینا کیان","slug":%q,"acceptedContractVersion":4}`, slug)
	ctx = context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: owner.ID, Role: "customer"})
	storeRequest := httptest.NewRequest(http.MethodPost, "/api/v1/stores/register", strings.NewReader(sellerBody)).WithContext(ctx)
	storeResponse := httptest.NewRecorder()
	handleRegisterStore(storeResponse, storeRequest, ctx, repository.NewStoreRepository(db))
	if storeResponse.Code != http.StatusCreated {
		t.Fatalf("store signup failed: %d %s", storeResponse.Code, storeResponse.Body)
	}
	if page := list("", `{"search":"ويترين كيان","role":"seller"}`); len(page.Items) != 1 || page.Items[0].ID != owner.ID || page.Items[0].Role != "customer" || !slices.Contains(page.Items[0].Capabilities, "seller") {
		t.Fatalf("seller signup was not attached to its customer account: %+v", page.Items)
	}

	supplierBody := fmt.Sprintf(`{"company_name":"شرکت کیان","contact_person":"آوا رضایی","phone":%q,"email":"signup-directory@example.invalid","warehouse_city":"قم","accepted_contract_version":4}`, supplierMobile)
	signup := NewSupplierHandlers(repository.NewSupplierRepository(db), nil, false)
	supplierResponse := httptest.NewRecorder()
	signup.HandleRegister(supplierResponse, httptest.NewRequest(http.MethodPost, "/api/v1/auth/supplier/register", strings.NewReader(supplierBody)))
	if supplierResponse.Code != http.StatusCreated {
		t.Fatalf("supplier signup failed: %d %s", supplierResponse.Code, supplierResponse.Body)
	}
	phoneDigits := strings.NewReplacer("0", "۰", "1", "۱", "2", "۲", "3", "۳", "4", "۴", "5", "۵", "6", "۶", "7", "۷", "8", "۸", "9", "۹")
	supplierPage := list("", fmt.Sprintf(`{"search":%q,"role":"supplier","status":"active"}`, phoneDigits.Replace(supplierMobile)))
	if len(supplierPage.Items) != 1 || supplierPage.Items[0].FullName != "آوا رضایی" || !slices.Contains(supplierPage.Items[0].Capabilities, "supplier") {
		t.Fatalf("supplier directory row missing registration details: %+v", supplierPage.Items)
	}
	supplierID := supplierPage.Items[0].ID
	profile := func(id string) repository.AdminDirectoryProfile {
		t.Helper()
		response := directoryRequest(handler, http.MethodGet, directoryRoute+"/"+id, "", token)
		var profile repository.AdminDirectoryProfile
		if response.Code != http.StatusOK || response.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(response.Body.Bytes(), &profile) != nil {
			t.Fatalf("profile failed: %d %s", response.Code, response.Body)
		}
		for _, prohibited := range []string{"password_hash", "tapin_token", "national_id"} {
			if strings.Contains(response.Body.String(), prohibited) {
				t.Fatalf("profile exposed private column %q", prohibited)
			}
		}
		return profile
	}
	if user := profile(owner.ID); len(user.Stores) != 1 || user.Stores[0].ID == "" || user.Stores[0].Slug != slug || user.Stores[0].OwnerName != "مینا کیان" || user.Stores[0].ContractVersion != 4 || user.Stores[0].ProductCount != 0 || len(user.Suppliers) != 0 {
		t.Fatalf("wrong storefront details or scope: %+v", user)
	}
	if user := profile(supplierID); user.Email != "signup-directory@example.invalid" || len(user.Suppliers) != 1 || user.Suppliers[0].ID == "" || user.Suppliers[0].City != "قم" || user.Suppliers[0].ContractVersion != 4 || user.Suppliers[0].ProductCount != 0 || len(user.Stores) != 0 {
		t.Fatalf("wrong supplier details or scope: %+v", user)
	}

	const total = 121
	if _, err := db.Exec(`INSERT INTO users (mobile, full_name, role, is_active, created_at)
		SELECT $1 || lpad(i::text, 4, '0'), $2, 'customer', i % 2 = 1, '2026-01-01T00:00:00Z'::timestamptz
		FROM generate_series(1, $3::int) i`, prefix, marker, total); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	query := "?limit=25"
	for {
		page := list(query, fmt.Sprintf(`{"search":%q}`, marker))
		if len(seen) == 0 && (page.Total == nil || *page.Total != total) {
			t.Fatalf("unexpected first-page total: %+v", page.Total)
		}
		for _, user := range page.Items {
			if seen[user.ID] {
				t.Fatal("duplicate account across pages with the same registration timestamp")
			}
			seen[user.ID] = true
		}
		if !page.HasMore {
			break
		}
		if page.NextCursor == "" || len(seen) > total {
			t.Fatal("invalid pagination state")
		}
		query = "?limit=25&cursor=" + url.QueryEscape(page.NextCursor)
	}
	if len(seen) != total {
		t.Fatalf("listed %d of %d accounts", len(seen), total)
	}
	if page := list("", fmt.Sprintf(`{"search":%q,"status":"inactive"}`, marker)); page.Total == nil || *page.Total != total/2 {
		t.Fatal("disabled accounts missing from status filter")
	}
	for _, endpoint := range []struct {
		method, path, body string
		status             int
	}{
		{http.MethodPost, directoryRoute + "?cursor=invalid", `{}`, http.StatusBadRequest},
		{http.MethodPost, directoryRoute, `{"role":"unknown"}`, http.StatusBadRequest},
		{http.MethodGet, directoryRoute + "/" + uuid.NewString(), "", http.StatusNotFound},
		{http.MethodPost, directoryRoute + "/" + supplierID, `{}`, http.StatusMethodNotAllowed},
	} {
		if response := directoryRequest(handler, endpoint.method, endpoint.path, endpoint.body, token); response.Code != endpoint.status {
			t.Fatalf("%s returned %d, want %d", endpoint.method, response.Code, endpoint.status)
		}
	}
}
