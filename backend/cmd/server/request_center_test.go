package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestRequestCenterDecisionAndHistory(t *testing.T) {
	db := supplierFlowDB(t)
	owner, other := supplierFlowSeed(t, db), supplierFlowSeed(t, db)
	ctx := context.Background()
	suppliers := repository.NewSupplierRepository(db)
	admin := repository.NewAdminRepository(db)
	type page struct {
		Total, Pending int
		Items          []struct{ ID, Kind, Status, Owner, Reason string }
	}
	get := func(query string, code int, roles ...string) page {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/api/v1/admin/approvals?scope=center&"+query, nil)
		r = r.WithContext(context.WithValue(ctx, userClaimsKey, &auth.UserClaims{Capabilities: roles}))
		handleGetApprovals(w, r, r.Context(), admin)
		var p page
		if w.Code != code || code == 200 && json.Unmarshal(w.Body.Bytes(), &p) != nil {
			t.Fatalf("center %d want %d", w.Code, code)
		}
		for _, forbidden := range []string{"challenger_payload", "secret-test-field", "sheba", "document_type", "owner_user_id", "account_holder_name"} {
			if strings.Contains(w.Body.String(), forbidden) {
				t.Fatal("private payload leaked")
			}
		}
		return p
	}
	get("", 403, "admin")
	get("", 403, "supplier")
	get("", 403, "super_admin", "warehouse_staff")
	get("offset=-1", 400, "super_admin")
	get("from=invalid", 400, "super_admin")
	initial := get("", 200, "super_admin")
	if initial.Total != initial.Pending {
		t.Fatal("pending total differs")
	}
	title := "Fixture " + uuid.NewString()
	submit := func() (string, error) {
		return suppliers.CreateExclusivityChallenge(ctx, owner.supplier, "same_variant", 2300, map[string]interface{}{"title": title, "internal": "secret-test-field"}, &repository.DuplicateProduct{ID: other.product, Title: "Fixture", SupplierID: other.supplier}, "black", "", nil)
	}
	type result struct {
		id  string
		err error
	}
	ch := make(chan result, 2)
	for i := 0; i < 2; i++ {
		go func() { id, e := submit(); ch <- result{id, e} }()
	}
	one, two := <-ch, <-ch
	if one.err != nil || two.err != nil || one.id == "" || one.id != two.id {
		t.Fatalf("replay failed %v %v", one.err, two.err)
	}
	id := one.id
	defer db.Exec("DELETE FROM exclusivity_challenges WHERE id=$1", id)
	p := get("kind=challenge&role=supplier&q="+id, 200, "super_admin")
	if p.Pending != initial.Pending+1 || p.Total != 1 || len(p.Items) != 1 || p.Items[0].ID != id || p.Items[0].Owner != owner.supplier {
		t.Fatal("missing scoped submission")
	}
	if get("q="+id+"&role=customer", 200, "super_admin").Total != 0 {
		t.Fatal("role filter")
	}
	if get("q="+id+"&until=2000-01-01T00:00:00Z", 200, "super_admin").Total != 0 {
		t.Fatal("date filter")
	}
	if get("q="+id+"&offset=25", 200, "super_admin").Total != 1 {
		t.Fatal("count lost on empty page")
	}
	review := func(body string, want int) {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", "/api/v1/admin/exclusivity-challenges/"+id+"/review", strings.NewReader(body))
		r = r.WithContext(context.WithValue(ctx, userClaimsKey, &auth.UserClaims{Capabilities: []string{"super_admin"}, FullName: "Test Reviewer"}))
		wr69AdminExclusivityChallenges(w, r, db)
		if w.Code != want {
			t.Fatalf("review %d want %d", w.Code, want)
		}
	}
	review(`{"decision":"rejected"}`, 400)
	review(`{"decision":"rejected","reason":"test reason"}`, 200)
	review(`{"decision":"approved"}`, 409)
	history := get("status=rejected&q="+id, 200, "super_admin")
	if history.Total != 1 || history.Pending != initial.Pending || history.Items[0].Reason != "test reason" {
		t.Fatal("history mismatch")
	}
	rows, err := suppliers.ListSupplierExclusivityChallenges(ctx, owner.supplier)
	if err != nil || len(rows) != 1 || rows[0].ID != id || rows[0].Status != "rejected" || rows[0].RejectionReason == nil || *rows[0].RejectionReason != "test reason" {
		t.Fatal("supplier did not see outcome", err)
	}
	if rows, e := suppliers.ListSupplierExclusivityChallenges(ctx, other.supplier); e != nil || len(rows) != 0 {
		t.Fatal("tenant isolation", e)
	}
	var count int
	if e := db.QueryRow(`SELECT count(*) FROM notification_outbox WHERE recipient_user_id=$1 AND payload->>'request_id'=$2 AND payload->>'panel'='supplier' AND payload->>'supplier_id'=$3`, owner.user, id, owner.supplier).Scan(&count); e != nil || count != 1 {
		t.Fatal("wrong decision notices", count, e)
	}
}

func TestRequestCenterReplayAndPagination(t *testing.T) {
	db := supplierFlowDB(t)
	owner := supplierFlowSeed(t, db)
	repo := repository.NewSupplierRepository(db)
	admin := repository.NewAdminRepository(db)
	ctx := context.Background()
	for name, create := range map[string]func() (string, error){
		"brand": func() (string, error) {
			return repo.RequestBrand(ctx, owner.supplier, repository.BrandRequest{Name: owner.product, Origin: "iran", Relation: "public", Shared: true, Description: "reference for fixture brand"})
		},
		"warranty": func() (string, error) {
			return repo.RequestWarrantyProperty(ctx, owner.supplier, owner.product, "test", "This is an isolated warranty description for tests", []string{"test.png"})
		},
		"product": func() (string, error) {
			return repo.ProposeProduct(ctx, owner.supplier, map[string]interface{}{"title": owner.product, "supplierBaseCost": float64(1200)})
		},
	} {
		t.Run(name, func(t *testing.T) {
			id, e := create()
			if e != nil {
				t.Fatal(e)
			}
			again, e := create()
			if e != nil || again != id {
				t.Fatal("retry did not return original id", e)
			}
			if e = repo.ResubmitCatalogReview(ctx, owner.supplier, id, map[string]interface{}{"title": "wrong"}); e == nil {
				t.Fatal("invalid resubmit")
			}
			if name == "product" {
				return
			}
			if e = admin.ReviewPendingApproval(ctx, id, "approved", ""); e != nil {
				t.Fatal(e)
			}
			if e = admin.ReviewPendingApproval(ctx, id, "approved", ""); e != repository.ErrApprovalNotPending {
				t.Fatal("duplicate decision", e)
			}
			var n int
			if e = db.QueryRow(`SELECT count(*) FROM notification_outbox WHERE recipient_user_id=$1 AND COALESCE(payload->>'request_id',payload->>'approval_id')=$2 AND payload->>'panel'='supplier'`, owner.user, id).Scan(&n); e != nil || n != 1 {
				t.Fatal("missing result", e, n)
			}
		})
	}
	prefix := "page-" + uuid.NewString()[:8]
	_, err := db.Exec(`INSERT INTO pending_approvals(id,entity_type,target_id,title,requested_by,status,requested_data,created_at)
 SELECT $1::text||i,'store_name',$1,'test',$2,'pending','{}',now() FROM generate_series(1,47) i`, prefix, owner.user)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Exec("DELETE FROM pending_approvals WHERE target_id=$1", prefix)
	ids := map[string]bool{}
	for _, offset := range []int{0, 25, 50} {
		raw, e := admin.RequestCenter(ctx, repository.RequestFilter{State: "waiting", Search: prefix, Offset: offset})
		var p struct {
			Total int
			Items []struct{ ID string }
		}
		if e != nil || json.Unmarshal(raw, &p) != nil || p.Total != 47 || len(p.Items) > 25 {
			t.Fatal("page", e)
		}
		for _, row := range p.Items {
			if ids[row.ID] {
				t.Fatal("duplicate across pages")
			}
			ids[row.ID] = true
		}
	}
	if len(ids) != 47 {
		t.Fatal("missing rows", len(ids))
	}
}

func TestRequestCenterStoreReceiptAndAudit(t *testing.T) {
	db := supplierFlowDB(t)
	owner := supplierFlowSeed(t, db)
	ctx := context.Background()
	admin := repository.NewAdminRepository(db)
	id := "audit-store-" + uuid.NewString()[:8]
	if _, err := db.Exec(`INSERT INTO stores(id,name,slug,owner_name,owner_user_id,status) VALUES ($1,'Fixture',$1,'test',$2,'pending')`, id, owner.user); err != nil {
		t.Fatal(err)
	}
	defer db.Exec(`DELETE FROM stores WHERE id=$1`, id)
	for _, code := range []int{200, 409} {
		w := httptest.NewRecorder()
		handleReviewStore(w, httptest.NewRequest("POST", "/", strings.NewReader(`{"reason":"fixture"}`)), ctx, id, "rejected", admin)
		if w.Code != code {
			t.Fatalf("store decision %d want %d", w.Code, code)
		}
	}
	if err := admin.ReviewStore(ctx, "missing", "active", ""); err != repository.ErrApprovalNotPending {
		t.Fatal("missing target returned success", err)
	}
	var n int
	if e := db.QueryRow(`SELECT count(*) FROM notification_outbox WHERE recipient_user_id=$1 AND payload->>'request_id'=$2 AND payload->>'panel'='seller'`, owner.user, id).Scan(&n); e != nil || n != 1 {
		t.Fatal(e, n)
	}
	sqlText, err := os.ReadFile("../../internal/repository/request_center_audit.sql")
	if err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	_, err = tx.Exec(`INSERT INTO pending_approvals(id,entity_type,target_id,title,requested_by,status,requested_data,created_at)
 VALUES($1,'store_name',$1,'missing owner','no-owner','pending','{}',now()-interval '10 days')`, id)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := tx.Query(string(sqlText))
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	result := map[string]int{}
	for rows.Next() {
		var label string
		var count int
		if err = rows.Scan(&label, &count); err != nil {
			t.Fatal(err)
		}
		result[label] = count
	}
	if rows.Err() != nil || result["store_owner_mismatch"] < 1 || result["pending_over_7_days"] < 1 || result["approval_without_reviewer_notice"] < 1 {
		t.Fatal("audit missed orphan or overdue request", rows.Err())
	}
}

func TestRequestCenterAdminReceiptUsesOriginalStore(t *testing.T) {
	db := supplierFlowDB(t)
	owner, other := supplierFlowSeed(t, db), supplierFlowSeed(t, db)
	ctx := context.Background()
	admin := repository.NewAdminRepository(db)
	id := "test-center-" + uuid.NewString()[:8]
	if _, err := db.Exec(`INSERT INTO stores(id,name,slug,owner_name,owner_user_id,status) VALUES ($1,'Original',$1,'test',$2,'active')`, id, owner.user); err != nil {
		t.Fatal(err)
	}
	defer db.Exec(`DELETE FROM stores WHERE id=$1`, id)
	defer db.Exec(`DELETE FROM pending_approvals WHERE target_id=$1`, id)
	post := func(user string, want int) repository.PendingApproval {
		t.Helper()
		w := httptest.NewRecorder()
		body, _ := json.Marshal(map[string]any{"id": "forged", "entityType": "store_name", "targetId": id, "requestedBy": user, "requestedData": map[string]string{"value": "New title", "previousValue": "forged"}, "status": "approved"})
		handleCreateApproval(w, httptest.NewRequest("POST", "/", strings.NewReader(string(body))), ctx, admin)
		if w.Code != want {
			t.Fatalf("status %d want %d", w.Code, want)
		}
		var rec repository.PendingApproval
		if want == 201 && json.Unmarshal(w.Body.Bytes(), &rec) != nil {
			t.Fatal("invalid receipt")
		}
		return rec
	}
	post(other.user, 403)
	original := post(owner.user, 201)
	if original.ID == "" || original.ID == "forged" || original.CreatedAt.IsZero() || original.Status != "pending" || original.RequestedData["previousValue"] != "Original" || post(owner.user, 201).ID != original.ID {
		t.Fatal("bad receipt or replay")
	}
	if err := admin.ReviewPendingApproval(ctx, original.ID, "approved", ""); err != nil {
		t.Fatal(err)
	}
	var name string
	if err := db.QueryRow(`SELECT name FROM stores WHERE id=$1`, id).Scan(&name); err != nil || name != "New title" {
		t.Fatal("decision not applied", err)
	}
}

// A synthetic trigger rejects exactly one synthetic decision notice. A failed
// outbox write must not finalize approval or alter any balance.
func TestRequestCenterSettlementNoticeIsAtomic(t *testing.T) {
	db := supplierFlowDB(t)
	owner := supplierFlowSeed(t, db)
	ctx := context.Background()
	finance := repository.NewFinanceRepository(db)
	admin := repository.NewAdminRepository(db)
	id := "testpay" + uuid.NewString()[:8]
	_, err := db.Exec(`INSERT INTO payout_requests(id,supplier_id,recipient_type,recipient_name,shaba,bank_name,amount,status)
 VALUES($1,$2,'supplier','Fixture','IR060170000000000000000000','Test',100000,'pending')`, id, owner.supplier)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Exec(`DELETE FROM payout_requests WHERE id=$1`, id)
	assertState := func(state string, wantNotices int) {
		t.Helper()
		raw, e := admin.RequestCenter(ctx, repository.RequestFilter{Search: id, Kind: "settlement", State: state})
		var page struct {
			Total int
			Items []struct {
				ID, Status string
				Detail     struct{ Amount int64 }
			}
		}
		if e != nil || json.Unmarshal(raw, &page) != nil || page.Total != 1 || len(page.Items) != 1 || page.Items[0].ID != id || page.Items[0].Status != state || page.Items[0].Detail.Amount != 100000 || strings.Contains(string(raw), "IR060") {
			t.Fatalf("wrong payout projection %s: %v", state, e)
		}
		var count int
		if err := db.QueryRow(`SELECT count(*) FROM notification_outbox WHERE recipient_user_id=$1 AND payload->>'payout_id'=$2 AND payload->>'panel'='supplier' AND payload->>'reason'='fixture reason'`, owner.user, id).Scan(&count); err != nil || count != wantNotices {
			t.Fatalf("decision notices %d: %v", count, err)
		}
		if err := db.QueryRow(`SELECT count(*) FROM ledger_entries WHERE related_order_or_dispute=$1`, id).Scan(&count); err != nil || count != 0 {
			t.Fatal("decision moved money", err)
		}
	}
	assertState("pending", 0)
	// All identifiers below are generated by this test, never supplied by a client.
	_, err = db.Exec(`CREATE FUNCTION ` + id + `() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.payload->>'payout_id'='` + id + `' THEN RAISE EXCEPTION 'fixture notice failure'; END IF;
 RETURN NEW; END $$;
 CREATE TRIGGER ` + id + ` BEFORE INSERT ON notification_outbox FOR EACH ROW EXECUTE FUNCTION ` + id + `()`)
	if err != nil {
		t.Fatal(err)
	}
	cleanup := `DROP FUNCTION IF EXISTS ` + id + `() CASCADE`
	defer db.Exec(cleanup)
	if e := finance.ReviewSettlement(ctx, id, "rejected", "fixture reason", "fixture"); e == nil || !strings.Contains(e.Error(), "fixture notice failure") {
		t.Fatal("expected outbox failure", e)
	}
	assertState("pending", 0)
	if _, err = db.Exec(cleanup); err != nil {
		t.Fatal(err)
	}
	if err = finance.ReviewSettlement(ctx, id, "rejected", "fixture reason", "fixture"); err != nil {
		t.Fatal(err)
	}
	if err = finance.ReviewSettlement(ctx, id, "approved", "", "fixture"); err == nil {
		t.Fatal("second decision applied")
	}
	assertState("rejected", 1)
}
