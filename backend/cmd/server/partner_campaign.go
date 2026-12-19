package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/drup/platform/internal/auth"
)

const (
	sellerCapacity   = 50000
	supplierCapacity = 10000
	sellerUnits      = 35
	supplierUnits    = 135
)

type campaignProgress struct {
	StartedAt         time.Time `json:"startedAt"`
	EndsAt            time.Time `json:"endsAt"` // exclusive midnight in Tehran
	DaysRemaining     int       `json:"daysRemaining"`
	SellerRemaining   int64     `json:"sellerRemaining"`
	SupplierRemaining int64     `json:"supplierRemaining"`
	SellerUnits       int       `json:"sellerUnits"`
	SupplierUnits     int       `json:"supplierUnits"`
}

type partnerCampaign struct {
	campaignProgress
	DurationDays int   `json:"durationDays"`
	Revision     int64 `json:"revision"`
}

type campaignEdit struct {
	DurationDays int   `json:"durationDays"`
	Revision     int64 `json:"revision"`
}

func registerPartnerCampaignRoutes(mux *http.ServeMux, jwt *auth.JWTService, db *sql.DB) {
	mux.HandleFunc("/api/v1/public/partner-campaign", partnerCampaignHandler(db, false))
	mux.HandleFunc("/api/v1/admin/settings/partner-campaign", RequireCapabilities(jwt, "super_admin")(partnerCampaignHandler(db, true)))
}

func partnerCampaignHandler(db *sql.DB, admin bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		var edit *campaignEdit
		if admin && r.Method == http.MethodPut {
			edit = &campaignEdit{}
			decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
			decoder.DisallowUnknownFields()
			if decoder.Decode(edit) != nil || decoder.Decode(&struct{}{}) != io.EOF ||
				edit.DurationDays < 1 || edit.DurationDays > 365 || edit.Revision < 1 {
				t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "مدت کمپین را بین ۱ تا ۳۶۵ روز وارد کنید."})
				return
			}
		} else if !t01MethodOnly(w, r, http.MethodGet) {
			return
		}
		if t01DBNil(w, db) {
			return
		}
		campaign, err := loadPartnerCampaign(r.Context(), db, edit)
		if edit != nil && errors.Is(err, sql.ErrNoRows) {
			t01WriteJSON(w, http.StatusConflict, map[string]string{"error": "مدت کمپین تغییر کرده است. اطلاعات را دوباره دریافت کنید."})
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if admin {
			t01WriteJSON(w, http.StatusOK, campaign)
		} else {
			t01WriteJSON(w, http.StatusOK, campaign.campaignProgress)
		}
	}
}

// A registration and its capability grant commit together. The unique
// (user_id, capability) row retains its creation time on a second store,
// re-login or reactivation. Supplier team invitations are not registrations.
// Read the clock and both totals in one snapshot, including after an edit.
func loadPartnerCampaign(ctx context.Context, db *sql.DB, edit *campaignEdit) (partnerCampaign, error) {
	query := "SELECT started_at, duration_days, revision FROM partner_campaign WHERE id=1"
	var args []any
	if edit != nil {
		query = `UPDATE partner_campaign SET duration_days=$1, revision=revision+1
			WHERE id=1 AND revision=$2 RETURNING started_at, duration_days, revision`
		args = []any{edit.DurationDays, edit.Revision}
	}
	const totals = `), schedule AS (
		SELECT *, (started_at AT TIME ZONE 'Asia/Tehran')::date + duration_days AS end_date
		FROM campaign
	), period AS (
		SELECT *, end_date::timestamp AT TIME ZONE 'Asia/Tehran' AS ends_at
		FROM schedule
	)
	SELECT started_at, ends_at, duration_days, revision,
	       GREATEST(0, end_date - (statement_timestamp() AT TIME ZONE 'Asia/Tehran')::date),
	       sellers, suppliers
	FROM period CROSS JOIN LATERAL (
		SELECT count(*) FILTER (WHERE capability='seller') AS sellers,
		       count(*) FILTER (WHERE capability='supplier') AS suppliers
		FROM user_capabilities
		WHERE created_at >= started_at AND created_at < LEAST(ends_at,statement_timestamp())
		  AND ((capability='seller' AND source_type='store_ownership')
		    OR (capability='supplier' AND source_type='supplier_registration'))
	) registrations`
	var c partnerCampaign
	var sellers, suppliers int64
	err := db.QueryRowContext(ctx, "WITH campaign AS ("+query+totals, args...).Scan(
		&c.StartedAt, &c.EndsAt, &c.DurationDays, &c.Revision, &c.DaysRemaining, &sellers, &suppliers)
	if err != nil {
		return partnerCampaign{}, err
	}
	c.SellerUnits, c.SupplierUnits = sellerUnits, supplierUnits
	c.SellerRemaining = max(0, sellerCapacity-sellers*sellerUnits)
	c.SupplierRemaining = max(0, supplierCapacity-suppliers*supplierUnits)
	return c, nil
}
