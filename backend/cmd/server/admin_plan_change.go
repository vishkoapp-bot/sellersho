package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/google/uuid"
)

type planUpdate struct {
	ID           string    `json:"id"`
	UpdatedAt    time.Time `json:"updatedAt"`
	ProductLimit int       `json:"productLimit"`
	NicheLimit   int       `json:"nicheLimit"`
	Domains      int       `json:"allowedCustomDomains"`
	Stores       int       `json:"maxStores"`
	Price        int64     `json:"price"`
}

func (p planUpdate) valid() bool {
	if p.UpdatedAt.IsZero() || p.Domains < 0 || p.Domains > 100 || p.Stores < 1 || p.Stores > 100 || p.Price < 0 || p.Price > 1_000_000_000 {
		return false
	}
	switch p.ID {
	case "base":
		if p.Price != 0 || p.Domains != 0 || p.Stores != 1 {
			return false
		}
	case "bronze", "silver", "gold":
		if p.Price == 0 {
			return false
		}
	case "platinum":
		return p.Price > 0 && p.ProductLimit == 0 && p.NicheLimit == 0
	default:
		return false
	}
	return p.ProductLimit > 0 && p.ProductLimit <= 100000 && p.NicheLimit > 0 && p.NicheLimit <= 10000
}

func handleAdminPlanChange(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	actor, ok := r.Context().Value(userClaimsKey).(*auth.UserClaims)
	if !ok || actor == nil {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	if !actor.HasCapability("admin") {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	var raw map[string]json.RawMessage
	if decodeMoneyJSON(http.MaxBytesReader(w, r.Body, 4096), &raw) != nil || len(raw) != 7 {
		t01WriteJSON(w, 400, map[string]string{"error": "اطلاعات طرح کامل نیست."})
		return
	}
	for _, key := range []string{"id", "updatedAt", "price", "productLimit", "nicheLimit", "allowedCustomDomains", "maxStores"} {
		if len(raw[key]) == 0 || string(raw[key]) == "null" {
			t01WriteJSON(w, 400, map[string]string{"error": "اطلاعات طرح کامل نیست."})
			return
		}
	}
	var input planUpdate
	data, _ := json.Marshal(raw)
	if json.Unmarshal(data, &input) != nil || !input.valid() {
		t01WriteJSON(w, 400, map[string]string{"error": "قیمت یا ظرفیت‌های طرح معتبر نیست."})
		return
	}
	ctx := r.Context()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer tx.Rollback()
	// Compare the entire ladder under one lock so concurrent edits cannot
	// turn an upgrade into a reduction in a different resource.
	if _, err = tx.ExecContext(ctx, `SELECT id FROM subscription_plans WHERE billing_period<>'legacy' ORDER BY sort_order FOR UPDATE`); err != nil {
		writeInternalError(w, err)
		return
	}
	res, err := tx.ExecContext(ctx, `UPDATE subscription_plans SET price=$1,product_limit=GREATEST($2::int,1),niche_limit=$3,max_stores=$4,allowed_custom_domains=$5,updated_at=clock_timestamp()
 WHERE id=$6 AND updated_at=$7 AND billing_period<>'legacy'`, input.Price, input.ProductLimit, input.NicheLimit, input.Stores, input.Domains, input.ID, input.UpdatedAt)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 {
		t01WriteJSON(w, 409, map[string]string{"error": "این طرح تغییر کرده است. فهرست را به‌روز کنید."})
		return
	}
	var inverted bool
	if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM subscription_plans l JOIN subscription_plans h ON h.sort_order>l.sort_order
  WHERE h.billing_period<>'legacy' AND l.billing_period<>'legacy' AND (
   (NOT h.unlimited_products AND l.product_limit>h.product_limit)
   OR (h.niche_limit>0 AND l.niche_limit>h.niche_limit)
   OR l.max_stores>h.max_stores OR l.allowed_custom_domains>h.allowed_custom_domains
   OR (l.billing_period=h.billing_period AND l.price>h.price)))`).Scan(&inverted); err != nil {
		writeInternalError(w, err)
		return
	}
	if inverted {
		t01WriteJSON(w, 400, map[string]string{"error": "قیمت ماهانه و ظرفیت‌های طرح بالاتر نباید از طرح پایین‌تر کمتر باشد."})
		return
	}
	details, _ := json.Marshal(input)
	if _, err = tx.ExecContext(ctx, `INSERT INTO audit_logs(id,operator,action,category,details)
 VALUES ($1,$2,'seller_plan_update','subscription',$3)`, "plan-"+uuid.NewString(), actor.UserID, string(details)); err != nil {
		writeInternalError(w, err)
		return
	}
	if err = tx.Commit(); err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, 200, map[string]bool{"success": true})
}
