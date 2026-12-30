package main

import (
	"bytes"
	"context"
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

// Only the routing shape (not customer, supplier, or product data) may be
// supplied by an external fixture. All principals and sessions are disposable.
type queueEntry struct {
	ID    string `json:"id"`
	Kind  string `json:"entity_type"`
	Owned bool   `json:"owned"`
	Title string `json:"title"`
	Owner int    `json:"owner"`
}
type queueLink struct {
	Who    int    `json:"who"`
	Pos    int    `json:"pos"`
	Ref    string `json:"ref"`
	Status string `json:"status"`
}
type queueSnapshot struct {
	Queue    []queueEntry `json:"queue"`
	Delivery []queueLink  `json:"delivery"`
	Totals   []int        `json:"totals"`
}

func browserQueueShape(t *testing.T) (q queueSnapshot) {
	if path := os.Getenv("QUEUE_ROUTING_FIXTURE"); path != "" {
		input, err := os.ReadFile(path)
		if err != nil || json.Unmarshal(input, &q) != nil || len(q.Queue) != 24 || len(q.Delivery) != 48 || len(q.Totals) != 2 {
			t.Fatal("expected a 24-request routing fixture")
		}
		return
	}
	q.Totals = []int{520, 520}
	for i := 1; i <= 24; i++ {
		kind := "proposed_product"
		if i == 1 {
			kind = "product_addon"
		} else if i == 24 {
			kind = "product_amendment"
		}
		id := "prop-" + uuid.NewString()
		q.Queue = append(q.Queue, queueEntry{ID: id, Kind: kind, Owned: i != 2})
		for who := 1; who <= 2; who++ {
			pos, status := i, "pending"
			if i > 17 {
				pos = 240 + i
				if who == 1 {
					status = "read"
				}
			}
			q.Delivery = append(q.Delivery, queueLink{who, pos, id, status})
		}
	}
	return
}

func TestAdminQueueBrowser(t *testing.T) {
	mode := os.Getenv("QUEUE_DECISION")
	if mode != "baseline" && mode != "approved" && mode != "rejected" {
		t.Skip("opt in with QUEUE_DECISION on a fresh isolated database")
	}
	db := adminDecisionsDB(t)
	ctx := context.Background()
	var count int
	if db.QueryRow("SELECT count(*) FROM pending_approvals").Scan(&count) != nil || count != 0 {
		t.Fatal("requires empty isolated queue")
	}
	q := browserQueueShape(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	execSQL := func(stmt string, args ...any) { t.Helper(); _, err := db.Exec(stmt, args...); must(err) }
	rep := repository.NewSupplierRepository(db)
	admin := repository.NewAdminRepository(db)
	h := NewSupplierHandlers(rep, nil, false)
	h.pricingRepo = repository.NewPricingRepository(db)
	jwt := auth.NewJWTService(uuid.NewString())
	jwt.SetCapabilityReader(repository.NewCapabilityRepository(db))
	session := func(id, role string) string {
		var mobile string
		must(db.QueryRow("SELECT mobile FROM users WHERE id=$1", id).Scan(&mobile))
		token, err := jwt.GenerateTokenWithCapabilities(id, mobile, "Fixture", role, []string{role}, time.Minute*10)
		must(err)
		return token
	}
	owners := []supplierFlowFixture{supplierFlowSeed(t, db), supplierFlowSeed(t, db)}
	suppliers := []string{session(owners[0].user, "supplier"), session(owners[1].user, "supplier")}
	for i := range q.Queue {
		row := &q.Queue[i]
		row.Owner = i % 2
		f := owners[row.Owner]
		row.Title = fmt.Sprintf("کالای آزمایشی شماره %02d", i+1)
		var created string
		switch row.Kind {
		case "proposed_product":
			id, err := rep.ProposeProduct(ctx, f.supplier, map[string]any{"title": row.Title, "description": "مشخصات آزمایشی کالا", "categorySlug": "digital", "supplierBaseCost": float64(1000), "stock": float64(3), "supplierWarehouseId": f.warehouse})
			must(err)
			created = id
			if !row.Owned {
				execSQL("UPDATE pending_approvals SET requested_by='missing-owner' WHERE id=$1", id)
			}
		case "product_addon":
			a, err := rep.CreateSupplierAddon(ctx, f.supplier, &repository.SupplierAddon{Title: row.Title, Kind: "physical", PriceMode: "fixed", PriceValue: 2800})
			must(err)
			created = a.RequestID
		case "product_amendment":
			execSQL("UPDATE products SET is_active=true WHERE id=$1", f.product)
			r := httptest.NewRequest("PUT", productPrefix+f.product+"/availability", strings.NewReader(`{"isActive":false}`))
			c := context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: f.user, Role: "supplier"})
			w := httptest.NewRecorder()
			h.productEndpoint("")(w, r.WithContext(context.WithValue(c, supplierIDKey, f.supplier)))
			if w.Code != 202 {
				t.Fatal("amendment setup", w.Code)
			}
			var receipt struct {
				ID string `json:"amendmentId"`
			}
			must(json.Unmarshal(w.Body.Bytes(), &receipt))
			created = receipt.ID
		default:
			t.Fatal("unknown type")
		}
		if created == "" || row.ID == "" {
			t.Fatal("missing receipt")
		}
		// Replace only the just-created fixture notices with the ranked inbox below.
		execSQL("DELETE FROM notification_outbox WHERE kind='approval_requested' AND payload->>'approval_id'=$1", created)
		execSQL(`UPDATE pending_approvals SET id=$1,title=$2,created_at=now()-($3::int*interval '1 minute'),target_id=CASE WHEN target_id=id THEN $1 ELSE target_id END WHERE id=$4`, row.ID, row.Title, i, created)
	}
	var reviewers, admins []string
	for i, mobile := range accesspolicy.SuperAdminMobiles() {
		var id string
		must(db.QueryRow(`INSERT INTO users(mobile,full_name,role,is_active) VALUES ($1,'Fixture','customer',true) ON CONFLICT(mobile) DO UPDATE SET is_active=true RETURNING id`, mobile).Scan(&id))
		execSQL(`INSERT INTO user_capabilities(user_id,capability,source_type) VALUES ($1,'super_admin','test') ON CONFLICT(user_id,capability) DO NOTHING`, id)
		reviewers = append(reviewers, id)
		admins = append(admins, session(id, "super_admin"))
		raw, err := json.Marshal(q.Delivery)
		must(err)
		execSQL(`WITH links AS (SELECT * FROM jsonb_to_recordset($1) x(who int,pos int,ref text,status text) WHERE who=$2)
    INSERT INTO notification_outbox(recipient_user_id,kind,title,body,payload,status,created_at)
    SELECT $3, CASE WHEN a.id IS NULL THEN 'operations_alert' ELSE 'approval_requested' END,
     coalesce(a.title,'سابقهٔ آزمایشی'), 'فقط محیط آزمایشی',
     CASE WHEN a.id IS NULL THEN '{"panel":"admin"}'::jsonb ELSE jsonb_build_object('approval_id',l.ref,'entity_type',a.entity_type,'panel','admin') END,
     coalesce(l.status,'pending'),now()-n*interval '20 seconds'
    FROM generate_series(1,$4::int) n LEFT JOIN links l ON l.pos=n LEFT JOIN pending_approvals a ON a.id=l.ref`, string(raw), i+1, id, q.Totals[i])
	}
	if mode == "approved" {
		for _, row := range q.Queue {
			if row.Kind != "proposed_product" || !row.Owned {
				continue
			}
			data, err := rep.GetAdminFieldReview(ctx, row.ID)
			must(err)
			var fields []repository.FieldDecision
			for key, value := range repository.ReviewLeaves(data["proposal"].(map[string]any)) {
				fields = append(fields, repository.FieldDecision{Key: key, Decision: "approved", ValueHash: repository.ReviewValueHash(value)})
			}
			must(rep.SaveFieldReview(ctx, row.ID, reviewers[0], fields))
		}
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /admin", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, `<!doctype html><html lang="fa" dir="rtl"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div></html>`)
	})
	gate := RequireRoles(jwt, "admin")
	mux.HandleFunc("GET /api/v1/admin/notifications", gate(func(w http.ResponseWriter, r *http.Request) { handleAdminNotifications(w, r, db) }))
	mux.HandleFunc("POST /api/v1/admin/notifications/read", gate(func(w http.ResponseWriter, r *http.Request) { handleAdminNotificationsRead(w, r, db) }))
	mux.HandleFunc("GET /api/v1/admin/approvals", gate(func(w http.ResponseWriter, r *http.Request) { handleGetApprovals(w, r, r.Context(), admin) }))
	mux.HandleFunc("POST /api/v1/admin/approvals/{id}/review", gate(func(w http.ResponseWriter, r *http.Request) {
		handleReviewApproval(w, r, r.Context(), r.PathValue("id"), admin, rep, h)
	}))
	mux.HandleFunc("/api/v1/admin/product-field-reviews/", RequireCapabilities(jwt, "super_admin")(func(w http.ResponseWriter, r *http.Request) { handleProductFieldReview(w, r, rep) }))
	mux.HandleFunc("GET /api/v1/admin/overview/alerts", gate(func(w http.ResponseWriter, r *http.Request) { t01WriteJSON(w, 200, map[string]any{"data": []any{}}) }))
	mux.HandleFunc("GET /api/v1/supplier/notifications", RequireRoles(jwt, "supplier")(func(w http.ResponseWriter, r *http.Request) { handleSupplierNotifications(w, r, db) }))
	mux.HandleFunc("POST /api/v1/supplier/notifications/read", RequireRoles(jwt, "supplier")(func(w http.ResponseWriter, r *http.Request) { handleSupplierNotificationsRead(w, r, db) }))
	mux.HandleFunc("GET /api/v1/supplier/catalog/review/{id}", RequireRoles(jwt, "supplier")(func(w http.ResponseWriter, r *http.Request) {
		h.HandleGetCatalogReviewDetail(w, r, r.PathValue("id"))
	}))
	s := httptest.NewServer(mux)
	defer s.Close()
	payload, err := json.Marshal(map[string]any{"snapshot": q, "origin": s.URL, "admins": admins, "suppliers": suppliers, "mode": mode})
	must(err)
	cmd := exec.Command("node", "scripts/fixtures/catalog/admin-queue-e2e.mjs")
	cmd.Dir = "../../.."
	cmd.Stdin = bytes.NewReader(payload)
	log, err := cmd.Output()
	t.Log(string(log))
	if err != nil {
		t.Fatal("queue browser failed", err)
	}
	if mode == "baseline" {
		return
	}
	for _, row := range q.Queue {
		var status string
		must(db.QueryRow("SELECT status FROM pending_approvals WHERE id=$1", row.ID).Scan(&status))
		want, n := mode, 1
		if !row.Owned {
			want = "pending"
			n = 0
		}
		if status != want {
			t.Fatal("wrong final status", row.Kind, status)
		}
		must(db.QueryRow(`SELECT count(*) FROM notification_outbox WHERE kind<>'approval_requested' AND $1 IN (payload->>'approval_id',payload->>'proposal_id',payload->>'request_id')`, row.ID).Scan(&count))
		if count != n {
			t.Fatal("wrong result notification count", row.Kind, count)
		}
	}
}
