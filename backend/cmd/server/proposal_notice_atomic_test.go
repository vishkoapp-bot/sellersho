package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

// Force the last write to fail after the decision's side effects have run.
// The constraint is scoped to the fixture receipt, so unrelated notices work.
func TestProposalNoticeAtomic(t *testing.T) {
	db := adminDecisionsDB(t)
	ctx := context.Background()
	rep := repository.NewSupplierRepository(db)
	f := supplierFlowSeed(t, db)
	for _, mode := range []string{"approve", "reject", "correct"} {
		t.Run(mode, func(t *testing.T) {
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			title := "کالای آزمایشی " + uuid.NewString()
			id, err := rep.ProposeProduct(ctx, f.supplier, map[string]any{
				"title": title, "description": "مشخصات آزمایشی کالا", "categorySlug": "digital",
				"supplierBaseCost": float64(1000), "stock": float64(3), "supplierWarehouseId": f.warehouse,
			})
			must(err)
			data, err := rep.GetAdminFieldReview(ctx, id)
			must(err)
			var fields []repository.FieldDecision
			for k, v := range repository.ReviewLeaves(data["proposal"].(map[string]any)) {
				decision := repository.FieldDecision{Key: k, Decision: "approved", ValueHash: repository.ReviewValueHash(v)}
				if mode == "correct" {
					if k != "/title" {
						continue
					}
					decision.Decision, decision.Reason = "rejected", "نام کالا را اصلاح کنید"
				}
				fields = append(fields, decision)
			}
			if mode == "approve" {
				must(rep.SaveFieldReview(ctx, id, f.user, fields))
			}
			decide := func() error {
				switch mode {
				case "correct":
					return rep.SaveFieldReview(ctx, id, f.user, fields)
				case "reject":
					return rep.RejectProposal(ctx, id, "دلیل آزمایشی")
				default:
					_, err := rep.ApproveProposalWithWarehouse(ctx, id, "", f.warehouse, f.user)
					return err
				}
			}
			type state struct {
				status, approval                              string
				products, fields, history, notices, addressed int
			}
			read := func() (s state) {
				t.Helper()
				must(db.QueryRow(`SELECT status, to_jsonb(a)::text,
					(SELECT count(*) FROM products WHERE supplier_id=$2 AND title=$3),
					(SELECT count(*) FROM proposal_field_reviews WHERE proposal_id=$1),
					(SELECT count(*) FROM proposal_review_history WHERE proposal_id=$1),
					(SELECT count(*) FROM notification_outbox WHERE payload->>'proposal_id'=$1),
					(SELECT count(*) FROM notification_outbox WHERE payload->>'proposal_id'=$1
						AND payload->>'supplier_id'=$2 AND recipient_user_id=$4 AND payload->>'panel'='supplier')
					FROM pending_approvals a WHERE id=$1`, id, f.supplier, title, f.user).
					Scan(&s.status, &s.approval, &s.products, &s.fields, &s.history, &s.notices, &s.addressed))
				return
			}
			before := read()
			name := "test_notice_" + uuid.NewString()
			_, err = db.Exec("ALTER TABLE notification_outbox ADD CONSTRAINT " + pq.QuoteIdentifier(name) +
				" CHECK ((payload->>'proposal_id') IS DISTINCT FROM " + pq.QuoteLiteral(id) + ") NOT VALID")
			must(err)
			err = decide()
			// Exercise the HTTP path against the same fault. A failed outbox
			// write must neither return success nor expose database details.
			w := httptest.NewRecorder()
			adminCtx := context.WithValue(ctx, userClaimsKey, &auth.UserClaims{
				UserID: f.user, Role: "super_admin", Capabilities: []string{"super_admin"},
			})
			if mode == "correct" {
				raw, _ := json.Marshal(map[string]any{"fields": fields})
				req := httptest.NewRequest(http.MethodPut, "/api/v1/admin/product-field-reviews/"+id, bytes.NewReader(raw))
				handleProductFieldReview(w, req.WithContext(adminCtx), rep)
			} else {
				status := "rejected"
				if mode == "approve" {
					status = "approved"
				}
				raw, _ := json.Marshal(map[string]string{"status": status, "rejectionReason": "دلیل آزمایشی", "supplierWarehouseId": f.warehouse})
				req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/approvals/"+id+"/review", bytes.NewReader(raw))
				handleReviewApproval(w, req.WithContext(adminCtx), adminCtx, id, repository.NewAdminRepository(db), rep)
			}
			_, dropErr := db.Exec("ALTER TABLE notification_outbox DROP CONSTRAINT " + pq.QuoteIdentifier(name))
			must(dropErr)
			if w.Code != http.StatusInternalServerError || bytes.Contains(w.Body.Bytes(), []byte(name)) ||
				!bytes.Contains(w.Body.Bytes(), []byte("internal_error")) {
				t.Fatalf("unexpected response on notification failure, HTTP %d", w.Code)
			}
			var violation *pq.Error
			if !errors.As(err, &violation) || violation.Constraint != name {
				t.Fatalf("decision did not propagate the forced notification failure: %v", err)
			}
			if before.status != "pending" || read() != before {
				t.Fatal("failed notification changed the request, product, history or inbox")
			}
			must(decide())
			after := read()
			if after.notices != 1 || after.addressed != 1 || (mode == "approve" && (after.products != 1 || after.status != "approved")) ||
				(mode != "approve" && (after.products != 0 || after.status != "rejected")) {
				t.Fatal("retry must apply the decision and deliver one result to its owner")
			}
			err = decide()
			if (mode == "correct" && err != nil) || (mode != "correct" && !errors.Is(err, repository.ErrProposalNotPending)) || read() != after {
				t.Fatalf("repeated decision was not idempotent: %v", err)
			}
		})
	}
}
