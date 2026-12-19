package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/ippanel"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/testdb"
	"github.com/drup/platform/internal/testredis"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

func TestSupplierPermissionsUseRouteNotResourceID(t *testing.T) {
	for _, tc := range []struct{ path, permission string }{
		{"/api/v1/supplier/campaigns/settlement-campaign", "marketing.manage"},
		{"/api/v1/supplier/inbounds/team-sku", "inventory.manage"},
		{"/api/v1/supplier/orders/settlement-order", "orders.manage"},
		{"/api/v1/supplier/tapin/test", "orders.manage"},
		{"/api/v1/supplier/tapin/settings", "supplier.manage"},
		{"/api/v1/supplier/team/invite-otp", "supplier.manage"},
	} {
		if got := supplierPermissionForPath(http.MethodPost, tc.path); got != tc.permission {
			t.Errorf("%s permission = %s, want %s", tc.path, got, tc.permission)
		}
	}
}

func TestSupplierPostBoxesReadOnlyForDispatchers(t *testing.T) {
	const route = "/api/v1/supplier/tapin/post-boxes"
	if got := supplierPermissionForPath(http.MethodGet, route); got != "orders.manage" {
		t.Errorf("read permission = %s, want orders.manage", got)
	}
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
		if got := supplierPermissionForPath(method, route); got != "supplier.manage" {
			t.Errorf("%s permission = %s, want supplier.manage", method, got)
		}
	}
}

func TestSupplierMemberRegistrationRequiresInviteCode(t *testing.T) {
	db := supplierInviteTestDB(t)
	ctx := context.Background()
	repo := repository.NewSupplierRepository(db)
	owner, supplier := seedSupplierInviteOwner(t, db)

	payload := fmt.Sprintf(`{"fullName":"Colleague","username":"member-%s","mobile":"%s","roleKey":"orders","password":"synthetic-test-value"}`, uuid.NewString()[:8], supplierInviteFixtureMobile())
	req := httptest.NewRequest(http.MethodPost, "/api/v1/supplier/team", strings.NewReader(payload))
	req = req.WithContext(context.WithValue(req.Context(), userClaimsKey, &auth.UserClaims{UserID: owner.ID}))
	res := httptest.NewRecorder()
	handleSupplierMemberCreate(res, req, repo, nil)
	if res.Code != http.StatusBadRequest {
		t.Fatalf("unverified registration status = %d, want 400", res.Code)
	}
	if members, err := repo.ListMembers(ctx, supplier.ID); err != nil || len(members) != 0 {
		t.Fatalf("supplier registered an unverified member: members=%d, err=%v", len(members), err)
	}
}

func supplierInviteTestDB(t *testing.T) *sql.DB {
	t.Helper()
	dsn := os.Getenv("SELLERSHO_TEST_DATABASE_URL")
	root, err := testdb.Open(t, dsn)
	if err != nil {
		t.Fatal(err)
	}
	// Other HTTP fixtures rebuild shared tables with varchar IDs. Keep the
	// login and team checks on the same UUID schema as the migrated service.
	schema := "supplier_member_invite_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	quoted := pq.QuoteIdentifier(schema)
	if _, err := root.Exec("CREATE SCHEMA " + quoted); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = root.Exec("DROP SCHEMA " + quoted + " CASCADE") })
	conn, err := url.Parse(dsn)
	if err != nil {
		t.Fatal("invalid test database URL")
	}
	params := conn.Query()
	params.Set("search_path", schema)
	conn.RawQuery = params.Encode()
	db, err := testdb.Open(t, conn.String())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(supplierOTPStateTables); err != nil {
		t.Fatal(err)
	}
	return db
}

func seedSupplierInviteOwner(t *testing.T, db *sql.DB) (*domain.User, *domain.Supplier) {
	t.Helper()
	ctx := context.Background()
	suffix := uuid.New().String()[:8]
	owner := &domain.User{ID: uuid.NewString(), Mobile: supplierInviteFixtureMobile()}
	supplier := &domain.Supplier{ID: "sup-invite-" + suffix}
	if _, err := db.ExecContext(ctx, `INSERT INTO users(id, mobile, full_name, role, username) VALUES($1,$2,'Owner','supplier',$3)`, owner.ID, owner.Mobile, "invite-"+suffix); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO suppliers(id, owner_user_id, name, approval_status) VALUES($1,$2,'Team invite test','approved')`, supplier.ID, owner.ID); err != nil {
		t.Fatal(err)
	}
	if err := repository.NewCapabilityRepository(db).Grant(ctx, owner.ID, "supplier", "supplier_ownership", supplier.ID, nil); err != nil {
		t.Fatal(err)
	}
	return owner, supplier
}

func supplierInviteFixtureMobile() string {
	return fmt.Sprintf("09%09d", time.Now().UnixNano()%1e9)
}

func TestSupplierMemberInviteOTPRegistersAndScopesLogin(t *testing.T) {
	ctx := context.Background()
	db := supplierInviteTestDB(t)
	cache := testredis.Open(t, os.Getenv("SELLERSHO_TEST_REDIS_URL"), os.Getenv("SELLERSHO_TEST_REDIS_TOKEN"))
	repo := repository.NewSupplierRepository(db)
	capability := repository.NewCapabilityRepository(db)
	owner, supplier := seedSupplierInviteOwner(t, db)
	otherOwner, otherSupplier := seedSupplierInviteOwner(t, db)
	suffix := uuid.NewString()[:8]
	finance, err := repo.CreateMember(ctx, supplier.ID, owner.ID, "Finance", "finance-"+suffix, supplierInviteFixtureMobile(), "finance")
	if err != nil {
		t.Fatal(err)
	}
	manager, err := repo.CreateMember(ctx, supplier.ID, owner.ID, "Manager", "manager-"+suffix, supplierInviteFixtureMobile(), "manager")
	if err != nil {
		t.Fatal(err)
	}
	jwt := auth.NewJWTService("synthetic-supplier-invite-test")
	jwt.SetCapabilityReader(capability)
	makeToken := func(id, mobile string) string {
		t.Helper()
		token, err := jwt.GenerateToken(id, mobile, "Invite test", "supplier", time.Minute)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	ownerToken := makeToken(owner.ID, owner.Mobile)
	otherOwnerToken := makeToken(otherOwner.ID, otherOwner.Mobile)
	financeToken := makeToken(finance.UserID, finance.Mobile)
	managerToken := makeToken(manager.UserID, manager.Mobile)

	mobile := supplierInviteFixtureMobile()
	delivered := make(chan string, 8)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var msg struct {
			Recipients []string          `json:"recipients"`
			Params     map[string]string `json:"params"`
		}
		if err := json.NewDecoder(r.Body).Decode(&msg); err != nil || len(msg.Recipients) != 1 || !strings.HasSuffix(msg.Recipients[0], mobile[1:]) {
			t.Error("unexpected synthetic SMS destination")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		delivered <- msg.Params["code"]
		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprint(w, `{"meta":{"status":true},"data":{"message_outbox_ids":["supplier-invite-fixture"]}}`)
	}))
	defer provider.Close()
	otp := auth.NewOTPService(&repository.RedisClient{Client: cache}, "test")
	otp.ConfigureSMS(ippanel.New(provider.URL, "synthetic", "synthetic"), "synthetic", nil)
	mux := http.NewServeMux()
	registerSupplierTeamRoutes(mux, jwt, repo, otp)
	request := func(token, method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	const team = "/api/v1/supplier/team"
	const send = team + "/invite-otp"
	inviteBody := fmt.Sprintf(`{"mobile":"%s","roleKey":"orders"}`, mobile)
	if got := request("", http.MethodPost, send, inviteBody).Code; got != http.StatusUnauthorized {
		t.Fatalf("anonymous invite status = %d", got)
	}
	if got := request(financeToken, http.MethodPost, send, inviteBody).Code; got != http.StatusForbidden {
		t.Fatalf("finance member invite status = %d", got)
	}
	if len(delivered) != 0 {
		t.Fatal("unauthorized invite sent an SMS")
	}
	res := request(ownerToken, http.MethodPost, send+"?supplierId="+otherSupplier.ID, inviteBody)
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"expiresIn":300`) || len(delivered) != 1 {
		t.Fatalf("owner invite status = %d, sent=%d", res.Code, len(delivered))
	}
	inviteCode := <-delivered
	if len(inviteCode) != 6 || strings.Contains(res.Body.String(), inviteCode) {
		t.Fatal("invite must deliver a six-digit code only by SMS")
	}
	if got := request(ownerToken, http.MethodPost, send, inviteBody).Code; got != http.StatusTooManyRequests {
		t.Fatalf("invite resend cooldown status = %d", got)
	}
	if otp.VerifyOTP(ctx, mobile, inviteCode) {
		t.Fatal("invite code authenticated a session")
	}
	if _, err := otp.GenerateAndStoreOTP(ctx, mobile); err != nil || len(delivered) != 1 {
		t.Fatalf("could not issue a regular login OTP in isolation: %v", err)
	}
	loginCode := <-delivered
	registration := func(target, role, code string) string {
		return fmt.Sprintf(`{"mobile":"%s","roleKey":"%s","code":"%s","fullName":"Verified Member","username":"invited-%s"}`, target, role, code, suffix)
	}
	for _, tc := range []struct {
		name, token, body string
		want              int
	}{
		{"finance role", financeToken, registration(mobile, "orders", inviteCode), http.StatusForbidden},
		{"another manager", managerToken, registration(mobile, "orders", inviteCode), http.StatusUnprocessableEntity},
		{"another supplier", otherOwnerToken, registration(mobile, "orders", inviteCode), http.StatusUnprocessableEntity},
		{"changed mobile", ownerToken, registration(supplierInviteFixtureMobile(), "orders", inviteCode), http.StatusUnprocessableEntity},
		{"changed role", ownerToken, registration(mobile, "manager", inviteCode), http.StatusUnprocessableEntity},
		{"login code", ownerToken, registration(mobile, "orders", loginCode), http.StatusBadRequest},
		{"wrong code", ownerToken, registration(mobile, "orders", "000000"), http.StatusUnprocessableEntity},
	} {
		if got := request(tc.token, http.MethodPost, team, tc.body).Code; got != tc.want {
			t.Errorf("%s registration status = %d, want %d", tc.name, got, tc.want)
		}
	}
	if user, err := repository.NewUserRepository(db).FindByMobile(ctx, mobile); err != nil || user != nil {
		t.Fatalf("employee was registered before verification: found=%t err=%v", user != nil, err)
	}

	// Concurrent requests to consume one code must register exactly one user.
	responses := make(chan *httptest.ResponseRecorder, 2)
	var concurrent sync.WaitGroup
	for range 2 {
		concurrent.Add(1)
		go func() {
			defer concurrent.Done()
			responses <- request(ownerToken, http.MethodPost, team+"?supplierId="+otherSupplier.ID, registration("+98"+mobile[1:], "orders", inviteCode))
		}()
	}
	concurrent.Wait()
	close(responses)
	var statuses []int
	var member domain.SupplierMember
	for response := range responses {
		statuses = append(statuses, response.Code)
		if response.Code == http.StatusCreated {
			if err := json.Unmarshal(response.Body.Bytes(), &member); err != nil {
				t.Fatal("invalid team member response")
			}
		}
	}
	slices.Sort(statuses)
	if !slices.Equal(statuses, []int{http.StatusCreated, http.StatusUnprocessableEntity}) || member.SupplierID != supplier.ID || member.RoleKey != "orders" || member.Mobile != mobile || !slices.Equal(member.Permissions, []string{"orders.manage"}) {
		t.Fatalf("invite registration statuses = %v, supplier/role scope valid = %t", statuses, member.SupplierID == supplier.ID && member.RoleKey == "orders")
	}
	var storedPassword bool
	if err := db.QueryRow(`SELECT COALESCE(password_hash, '') <> '' FROM users WHERE id=$1`, member.UserID).Scan(&storedPassword); err != nil || storedPassword {
		t.Fatalf("passwordless account not provisioned: %v", err)
	}

	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/verify", strings.NewReader(fmt.Sprintf(`{"mobile":"%s","code":"%s","role":"supplier"}`, mobile, loginCode)))
	loginRes := httptest.NewRecorder()
	handleVerifyOTP(loginRes, loginReq, ctx, otp, repository.NewUserRepository(db), jwt, repo, capability, nil)
	var session struct {
		Token string `json:"token"`
	}
	if loginRes.Code != http.StatusOK || json.Unmarshal(loginRes.Body.Bytes(), &session) != nil || session.Token == "" {
		t.Fatalf("employee's regular OTP login status = %d", loginRes.Code)
	}
	if got := request(session.Token, http.MethodGet, team, "").Code; got != http.StatusForbidden {
		t.Fatalf("orders employee can access team management: %d", got)
	}
	if got := request(otherOwnerToken, http.MethodPut, team+"/"+member.ID, `{"roleKey":"manager"}`).Code; got != http.StatusNotFound {
		t.Fatalf("other supplier can change employee role: %d", got)
	}
	guard := RequireSupplierAccess(jwt, repo)(func(w http.ResponseWriter, r *http.Request) {
		if r.Context().Value(supplierIDKey) != supplier.ID {
			t.Error("employee's session did not use the supplier's scope")
		}
		w.WriteHeader(http.StatusNoContent)
	})
	for _, tc := range []struct {
		path   string
		status int
	}{{"/orders", http.StatusNoContent}, {"/settlement/history", http.StatusForbidden}, {"/inventory", http.StatusForbidden}} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/supplier"+tc.path, nil)
		req.Header.Set("Authorization", "Bearer "+session.Token)
		res := httptest.NewRecorder()
		guard(res, req)
		if res.Code != tc.status {
			t.Errorf("orders employee access to %s = %d, want %d", tc.path, res.Code, tc.status)
		}
	}
}
