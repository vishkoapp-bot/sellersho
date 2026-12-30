package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/drup/platform/internal/accesspolicy"
	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestPersistenceLegacyStoreChangesHaveCurrentContextAndCount(t *testing.T) {
	db := adminDecisionsDB(t)
	ctx := context.Background()
	storeID := "legacy-" + uuid.NewString()[:8]
	var owner string
	if err := db.QueryRow(`INSERT INTO users(mobile,full_name,role,is_active)
		VALUES ($1,'Legacy fixture','customer',true) RETURNING id`, fmt.Sprintf("0900%07d", uuid.New().ID()%1e7)).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO stores(id,name,slug,owner_name,owner_user_id)
		VALUES ($1,'نام فعلی',$1,'Owner',$2)`, storeID, owner); err != nil {
		t.Fatal(err)
	}
	count := func() int {
		t.Helper()
		w := httptest.NewRecorder()
		handleT01AdminOverviewSub(w, httptest.NewRequest("GET", "/api/v1/admin/overview/alerts", nil), db, "alerts")
		var result struct {
			Data []struct {
				ID, Tab string
				Count   int
			}
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil {
			t.Fatal("overview alerts", w.Code)
		}
		for _, row := range result.Data {
			if row.ID == "pendingStoreChanges" && row.Tab == "approvals" {
				return row.Count
			}
		}
		return 0
	}
	before := count()
	defer db.Exec(`DELETE FROM pending_approvals WHERE target_id=$1`, storeID)
	for i, kind := range []string{"store_name", "store_name", "store_slug", "custom_domain", "warranty_property"} {
		_, err := db.Exec(`INSERT INTO pending_approvals(id,entity_type,target_id,title,requested_data,requested_by,status)
			VALUES ($1,$2,$3,'Legacy request','{"value":"new-value"}',$4,'pending')`,
			fmt.Sprintf("%s-%d", storeID, i), kind, storeID, owner)
		if err != nil {
			t.Fatal(err)
		}
	}
	if delta := count() - before; delta != 4 {
		t.Fatalf("store changes count increased by %d", delta)
	}
	inbox, err := repository.NewAdminRepository(db).GetPendingApprovals(ctx, "pending")
	if err != nil {
		t.Fatal(err)
	}
	seen := 0
	for _, item := range inbox {
		if item.TargetID != storeID {
			continue
		}
		seen++
		if item.RequestedData["previousValue"] != nil || item.RequestedData["value"] != "new-value" {
			t.Fatal("legacy request data changed")
		}
		wantName := "نام فعلی"
		if item.EntityType == "warranty_property" {
			wantName = ""
		}
		wantCurrent := map[string]string{"store_name": "نام فعلی", "store_slug": storeID}[item.EntityType]
		if item.StoreName != wantName || item.CurrentValue != wantCurrent {
			t.Errorf("wrong store context for %s", item.EntityType)
		}
	}
	if seen != 5 {
		t.Fatalf("found %d legacy requests", seen)
	}
}

func TestPersistenceStoreRequestInboxAndDecisions(t *testing.T) {
	db := adminDecisionsDB(t)
	ctx := context.Background()
	repo := repository.NewStoreRepository(db)
	slug := "identity-" + uuid.NewString()[:8]
	createUser := func(mobile, capability string) string {
		t.Helper()
		var id string
		if err := db.QueryRow(`INSERT INTO users(mobile,full_name,role,is_active)
			VALUES ($1,'Inbox test','customer',true) ON CONFLICT(mobile) DO UPDATE SET is_active=true RETURNING id`, mobile).Scan(&id); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO user_capabilities(user_id,capability,source_type) VALUES ($1,$2,'test')
			ON CONFLICT(user_id,capability) DO NOTHING`, id, capability); err != nil {
			t.Fatal(err)
		}
		return id
	}
	fixtureMobile := func() string { return fmt.Sprintf("0900%07d", uuid.New().ID()%1e7) }
	owner := createUser(fixtureMobile(), "seller")
	admin := createUser(fixtureMobile(), "admin")
	superAdmin := createUser(accesspolicy.SuperAdminMobiles()[0], "super_admin")
	unverified := createUser(fixtureMobile(), "super_admin")
	defer db.Exec(`DELETE FROM user_capabilities WHERE user_id IN ($1,$2) AND source_type='test'`, admin, unverified)
	if _, err := db.Exec(`INSERT INTO stores(id,name,slug,owner_name,owner_user_id) VALUES($1,'نام قبلی',$1,'Owner',$2)`, slug, owner); err != nil {
		t.Fatal(err)
	}
	call := func(user, method, body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(method, "/api/v1/stores/"+slug+"/change-requests", strings.NewReader(body))
		r = r.WithContext(context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: user, Role: "seller"}))
		handleSellerStore(w, r, repo, nil, slug, "change-requests", "")
		return w
	}
	const input = `{"kind":"store_name","value":"  نام تازه  "}`
	for _, verb := range []string{"POST", "GET"} {
		if w := call(admin, verb, input); w.Code != 403 {
			t.Fatalf("foreign %s: %d", verb, w.Code)
		}
	}
	for _, body := range []string{`{"kind":"store_name","value":""}`, `{"kind":"store_slug","value":"admin"}`, `{"kind":"store_name","value":"نام قبلی"}`} {
		if w := call(owner, "POST", body); w.Code != 400 {
			t.Fatalf("invalid change: %d %s", w.Code, w.Body)
		}
	}
	results := make(chan *httptest.ResponseRecorder, 4)
	for i := 0; i < cap(results); i++ {
		go func() { results <- call(owner, "POST", input) }()
	}
	var id string
	for i := 0; i < cap(results); i++ {
		w := <-results
		var res struct {
			ID, Name string
			Change   repository.StoreIdentityChange
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &res) != nil || res.ID != slug || res.Name != "نام قبلی" || res.Change.ID == "" || res.Change.Value != "نام تازه" || res.Change.Status != "pending" {
			t.Fatalf("submission: %d %s", w.Code, w.Body)
		}
		if id != "" && id != res.Change.ID {
			t.Fatal("duplicate approval created")
		}
		id = res.Change.ID
	}
	if w := call(owner, "POST", `{"kind":"store_name","value":"نام دیگر"}`); w.Code != 409 {
		t.Fatal("competing request did not conflict", w.Code)
	}
	assertNotice := func(user, kind string) {
		t.Helper()
		var count int
		err := db.QueryRow(`SELECT count(*) FROM notification_outbox WHERE recipient_user_id=$1 AND kind=$2 AND payload->>'approval_id'=$3`, user, kind, id).Scan(&count)
		if err != nil || count != 1 {
			t.Fatalf("notice %q count=%d err=%v", kind, count, err)
		}
	}
	assertNotice(admin, "store_change_requested")
	assertNotice(superAdmin, "store_change_requested")
	var unauthorized bool
	if err := db.QueryRow(`SELECT EXISTS(SELECT 1 FROM notification_outbox WHERE recipient_user_id=$1 AND payload->>'approval_id'=$2)`, unverified, id).Scan(&unauthorized); err != nil || unauthorized {
		t.Fatal("unverified identity received a private request", err)
	}
	state := func() repository.StoreIdentityState {
		t.Helper()
		w := call(owner, "GET", "")
		var s repository.StoreIdentityState
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &s) != nil || w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("state: %d %s", w.Code, w.Body)
		}
		return s
	}
	if s := state(); s.Name != "نام قبلی" || len(s.Changes) != 1 || s.Changes[0].ID != id {
		t.Fatalf("pending: %+v", s)
	}
	w := httptest.NewRecorder()
	handleGetApprovals(w, httptest.NewRequest("GET", "/api/v1/admin/approvals?status=pending", nil), ctx, repository.NewAdminRepository(db))
	var inbox []repository.PendingApproval
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &inbox) != nil {
		t.Fatalf("inbox: %d %s", w.Code, w.Body)
	}
	seen := 0
	for _, item := range inbox {
		if item.ID == id && item.RequestedData["value"] == "نام تازه" && item.RequestedData["previousValue"] == "نام قبلی" {
			seen++
		}
	}
	if seen != 1 {
		t.Fatalf("found %d matching approvals", seen)
	}
	w = httptest.NewRecorder()
	handleT01AdminOverviewSub(w, httptest.NewRequest("GET", "/api/v1/admin/overview/alerts", nil), db, "alerts")
	if !strings.Contains(w.Body.String(), "pendingStoreChanges") {
		t.Fatal("missing overview alert", w.Body)
	}
	if w := reviewAdminDecision(db, id, `{"status":"approved"}`); w.Code != 200 {
		t.Fatalf("approved: %d %s", w.Code, w.Body)
	}
	if w := reviewAdminDecision(db, id, `{"status":"rejected"}`); w.Code != 409 {
		t.Fatal("duplicate review", w.Code)
	}
	assertNotice(owner, "store_change_approved")
	if s := state(); s.Name != "نام تازه" || s.Changes[0].Status != "approved" {
		t.Fatalf("approved: %+v", s)
	}
	if w := call(owner, "POST", `{"kind":"store_slug","value":"New-Store"}`); w.Code != 200 {
		t.Fatal(w.Body)
	}
	for _, change := range state().Changes {
		if change.Kind == "store_slug" && change.Value == "new-store" {
			id = change.ID
		}
	}
	if w := reviewAdminDecision(db, id, `{"status":"rejected","rejectionReason":"تکراری"}`); w.Code != 200 {
		t.Fatal(w.Body)
	}
	s := state()
	if s.Slug != slug || len(s.Changes) != 2 || (s.Changes[0].RejectionReason != "تکراری" && s.Changes[1].RejectionReason != "تکراری") {
		t.Fatalf("rejected: %+v", s)
	}
	assertNotice(owner, "approval_rejected")
	public := httptest.NewRecorder()
	handleStoresBlock(nil, repo, nil, nil, nil, nil).ServeHTTP(public, httptest.NewRequest("GET", "/api/v1/stores/"+slug, nil))
	if public.Code != 200 || !strings.Contains(public.Body.String(), "نام تازه") || strings.Contains(public.Body.String(), "تکراری") {
		t.Fatal("public response missing update or exposes private decision")
	}
	nextSlug := slug + "-approved"
	if w := call(owner, "POST", `{"kind":"store_slug","value":"`+nextSlug+`"}`); w.Code != 200 {
		t.Fatal(w.Body)
	}
	for _, change := range state().Changes {
		if change.Value == nextSlug {
			id = change.ID
		}
	}
	if w := reviewAdminDecision(db, id, `{"status":"approved"}`); w.Code != 200 {
		t.Fatal("slug approval", w.Code, w.Body)
	}
	if s := state(); s.Slug != nextSlug {
		t.Fatalf("open seller tab could not recover approved address: %+v", s)
	}
}

func TestPersistenceOriginalityBothDirections(t *testing.T) {
	db := adminDecisionsDB(t)
	f := supplierFlowSeed(t, db)
	ctx := context.Background()
	patch := func(id, body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		wr69AdminProducts(w, httptest.NewRequest("PATCH", "/api/v1/admin/products/"+id+"/originality", strings.NewReader(body)), db)
		return w
	}
	if patch(f.product, "{}").Code != 400 || patch("absent-product", `{"isOriginal":false}`).Code != 404 {
		t.Fatal("missing values or products acknowledged")
	}
	for _, want := range []bool{false, true} {
		body, _ := json.Marshal(map[string]bool{"isOriginal": want})
		w := patch(f.product, string(body))
		var ack struct {
			ID         string
			Success    bool
			IsOriginal *bool
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &ack) != nil || !ack.Success || ack.ID != f.product || ack.IsOriginal == nil || *ack.IsOriginal != want {
			t.Fatal(w.Code, w.Body)
		}
		repo := repository.NewCatalogRepository(db)
		detail, err := repo.GetProductByID(ctx, f.product)
		if err != nil || detail == nil || detail.IsOriginal != want {
			t.Fatalf("detail original=%t err=%v", want, err)
		}
		onlyOriginal := true
		rows, err := repo.GetProducts(ctx, repository.ProductFilter{IsOriginal: &onlyOriginal, StoreScoped: true, StoreProductIDs: []string{f.product}})
		if err != nil || (len(rows) == 1) != want {
			t.Fatalf("original filter %t rows=%d err=%v", want, len(rows), err)
		}
		w = httptest.NewRecorder()
		wr69AdminProducts(w, httptest.NewRequest("GET", "/api/v1/admin/products/active-catalog", nil), db)
		var items []struct {
			ID         string
			IsOriginal *bool
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &items) != nil {
			t.Fatal("read catalog", w.Code)
		}
		found := false
		for _, item := range items {
			if item.ID == f.product {
				found = item.IsOriginal != nil && *item.IsOriginal == want
			}
		}
		if !found {
			t.Fatal("catalog failed to reflect saved value", want)
		}
	}
}

func TestPersistenceAddonReviewAndReplacement(t *testing.T) {
	db := adminDecisionsDB(t)
	ctx := context.Background()
	f := supplierFlowSeed(t, db)
	repo := repository.NewSupplierRepository(db)
	a, err := repo.CreateSupplierAddon(ctx, f.supplier, &repository.SupplierAddon{Title: "اول", Kind: "service", PriceMode: "fixed", PriceValue: 100})
	if err != nil {
		t.Fatal(err)
	}
	pending := func() string {
		t.Helper()
		var id string
		if err := db.QueryRow(`SELECT min(id) FROM pending_approvals WHERE target_id=$1 AND entity_type='product_addon' AND status='pending' HAVING count(*)=1`, a.ID).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	check := func(title, status string, active bool, price float64) {
		t.Helper()
		live, err := repo.GetSupplierAddon(ctx, f.supplier, a.ID)
		if err != nil || live == nil || live.Title != title || live.ApprovalStatus != status || live.IsActive != active || live.PriceValue != price {
			t.Fatalf("addon: %+v err=%v", live, err)
		}
	}
	const approve = `{"status":"approved"}`
	const reject = `{"status":"rejected","rejectionReason":"اصلاح شود"}`
	stale := pending()
	if a.RequestID != stale {
		t.Fatal("missing addon review receipt")
	}
	retry := *a
	retry.ID = ""
	again, err := repo.CreateSupplierAddon(ctx, f.supplier, &retry)
	if err != nil || again.ID != a.ID || again.RequestID != stale {
		t.Fatal("duplicate addon created", err)
	}
	if err := repo.SetSupplierAddonActive(ctx, f.supplier, a.ID, true); err == nil {
		t.Fatal("unapproved addon activated")
	}
	a.Title = "دوم"
	if err := repo.UpdateSupplierAddonInPlace(ctx, f.supplier, a); err != nil {
		t.Fatal(err)
	}
	if w := reviewAdminDecision(db, stale, approve); w.Code != 409 {
		t.Fatal("stale approval", w.Code)
	}
	if w := reviewAdminDecision(db, pending(), reject); w.Code != 200 {
		t.Fatal(w.Body)
	}
	check("دوم", "rejected", false, 100)
	if err := repo.UpdateSupplierAddonInPlace(ctx, f.supplier, a); err != nil {
		t.Fatal(err)
	}
	if w := reviewAdminDecision(db, pending(), approve); w.Code != 200 {
		t.Fatal(w.Body)
	}
	check("دوم", "approved", false, 100)
	if err := repo.SetSupplierAddonActive(ctx, f.supplier, a.ID, true); err != nil {
		t.Fatal(err)
	}
	a.Title = "سوم"
	a.PriceValue = 500
	if err := repo.UpdateSupplierAddonInPlace(ctx, f.supplier, a); err == nil {
		t.Fatal("approved edit bypassed review")
	}
	if err := repo.StageSupplierAddonUpdate(ctx, f.supplier, a); err != nil {
		t.Fatal(err)
	}
	check("دوم", "approved", true, 100)
	if live, err := repo.GetSupplierAddon(ctx, f.supplier, a.ID); err != nil || live == nil || live.ProposalStatus != "pending" {
		t.Fatalf("missing pending edit: %+v %v", live, err)
	}
	if w := reviewAdminDecision(db, pending(), reject); w.Code != 200 {
		t.Fatal(w.Body)
	}
	check("دوم", "approved", true, 100)
	if live, err := repo.GetSupplierAddon(ctx, f.supplier, a.ID); err != nil || live == nil || live.ProposalStatus != "rejected" || live.RejectionReason == nil || *live.RejectionReason != "اصلاح شود" {
		t.Fatalf("missing edit rejection: %+v %v", live, err)
	}
	if err := repo.StageSupplierAddonUpdate(ctx, f.supplier, a); err != nil {
		t.Fatal(err)
	}
	if w := reviewAdminDecision(db, pending(), approve); w.Code != 200 {
		t.Fatal(w.Body)
	}
	check("سوم", "approved", true, 500)
	h := &SupplierHandlers{supplierRepo: repo}
	write := func(action string, body string, want int) {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest("PUT", "/api/v1/supplier/addons/"+a.ID+"/"+action, strings.NewReader(body))
		req = req.WithContext(context.WithValue(ctx, supplierIDKey, f.supplier))
		if action == "active" {
			req.Method = "PATCH"
			h.HandleSetSupplierAddonActive(w, req, a.ID)
		} else {
			h.HandleSetSupplierAddonAttachments(w, req, a.ID)
		}
		var ack struct {
			OK bool
			ID string
		}
		if w.Code != want || (want == 200 && (json.Unmarshal(w.Body.Bytes(), &ack) != nil || !ack.OK || ack.ID != a.ID)) {
			t.Fatalf("%s: %d %s", action, w.Code, w.Body)
		}
	}
	write("active", `{}`, 400)
	check("سوم", "approved", true, 500)
	write("active", `{"isActive":false}`, 200)
	check("سوم", "approved", false, 500)
	write("attachments", `{"attachments":[{"scopeType":"product","productId":"`+f.product+`"}]}`, 200)
	write("attachments", `{}`, 400)
	write("attachments", `{"attachments":[{}]}`, 400)
	if live, err := repo.GetSupplierAddon(ctx, f.supplier, a.ID); err != nil || live == nil || len(live.Attachments) != 1 || live.Attachments[0].ProductID != f.product {
		t.Fatalf("invalid request cleared attachments: %+v %v", live, err)
	}
	write("attachments", `{"attachments":[]}`, 200)
	if live, err := repo.GetSupplierAddon(ctx, f.supplier, a.ID); err != nil || live == nil || len(live.Attachments) != 0 {
		t.Fatalf("explicit clear did not persist: %+v %v", live, err)
	}
}
