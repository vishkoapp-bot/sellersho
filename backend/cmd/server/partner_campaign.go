package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/contentpolicy"
)

const (
	sellerCapacity   = 50000
	supplierCapacity = 10000
	sellerUnits      = 35
	supplierUnits    = 135
)

type campaignProgress struct {
	ServerNow         time.Time       `json:"serverNow"`
	StartedAt         time.Time       `json:"startedAt"`
	EndsAt            time.Time       `json:"endsAt"` // exclusive midnight in Tehran
	DaysRemaining     int             `json:"daysRemaining"`
	SellerRemaining   int64           `json:"sellerRemaining"`
	SupplierRemaining int64           `json:"supplierRemaining"`
	SellerUnits       int             `json:"sellerUnits"`
	SupplierUnits     int             `json:"supplierUnits"`
	SellerState       string          `json:"sellerState"`
	SupplierState     string          `json:"supplierState"`
	Content           campaignContent `json:"content"`
}

// This is publication copy, not a grant of credit or a subscription.
// Only a super-admin can supply it. No offer or contact is seeded.
type campaignContent struct {
	Title              string   `json:"title"`
	About              string   `json:"about"`
	SupportPhone       string   `json:"supportPhone"`
	OperationsImage    string   `json:"operationsImage,omitempty"`
	OperationsCaption  string   `json:"operationsCaption,omitempty"`
	PrivacyNotice      string   `json:"privacyNotice,omitempty"`
	ReturnsPolicy      string   `json:"returnsPolicy,omitempty"`
	SellerBenefits     []string `json:"sellerBenefits"`
	SupplierBenefits   []string `json:"supplierBenefits"`
	SupplierCommission string   `json:"supplierCommission"`
	SupplierSettlement string   `json:"supplierSettlement"`
}

var campaignSupportPhone = regexp.MustCompile(`^0[1-9][0-9]{9}$`)

func (c *campaignContent) normalize() bool {
	c.Title = strings.TrimSpace(c.Title)
	c.About = strings.TrimSpace(c.About)
	c.OperationsImage = strings.TrimSpace(c.OperationsImage)
	c.OperationsCaption = strings.TrimSpace(c.OperationsCaption)
	c.PrivacyNotice = strings.TrimSpace(c.PrivacyNotice)
	c.ReturnsPolicy = strings.TrimSpace(c.ReturnsPolicy)
	// Operations proof is an approved local upload plus a description.
	// It must never introduce an external tracker, arbitrary HTML or URL.
	if (c.OperationsImage == "") != (c.OperationsCaption == "") ||
		(c.OperationsImage != "" && !contentpolicy.UploadPath(c.OperationsImage, "banners")) ||
		!contentpolicy.ValidText(c.OperationsCaption, 160) || !contentpolicy.ValidText(c.PrivacyNotice, 500) ||
		!contentpolicy.ValidText(c.ReturnsPolicy, 500) {
		return false
	}
	c.SupplierCommission = strings.TrimSpace(c.SupplierCommission)
	c.SupplierSettlement = strings.TrimSpace(c.SupplierSettlement)
	c.SupportPhone = normalizePersianDigits(strings.TrimSpace(c.SupportPhone))
	if !contentpolicy.ValidText(c.Title, 100) || !contentpolicy.ValidText(c.About, 500) ||
		!contentpolicy.ValidText(c.SupplierCommission, 500) || !contentpolicy.ValidText(c.SupplierSettlement, 500) ||
		(c.SupportPhone != "" && !campaignSupportPhone.MatchString(c.SupportPhone)) {
		return false
	}
	for _, list := range []*[]string{&c.SellerBenefits, &c.SupplierBenefits} {
		if len(*list) > 6 {
			return false
		}
		if *list == nil {
			*list = []string{}
		}
		seen := make(map[string]bool)
		for i, value := range *list {
			value = strings.TrimSpace(value)
			if value == "" || seen[value] || strings.ContainsAny(value, "\r\n") || !contentpolicy.ValidText(value, 160) {
				return false
			}
			seen[value] = true
			(*list)[i] = value
		}
	}
	return true
}

func (c campaignProgress) state(remaining int64, units int) string {
	switch {
	case c.ServerNow.Before(c.StartedAt):
		return "upcoming"
	case !c.ServerNow.Before(c.EndsAt):
		return "ended"
	case remaining < int64(units):
		return "full"
	default:
		return "active"
	}
}

func (c campaignProgress) public() campaignProgress {
	if c.SellerState != "active" || c.Content.Title == "" {
		c.Content.SellerBenefits = []string{}
	}
	if c.SupplierState != "active" || c.Content.Title == "" {
		c.Content.SupplierBenefits = []string{}
	}
	if len(c.Content.SellerBenefits)+len(c.Content.SupplierBenefits) == 0 {
		c.Content.Title = ""
	}
	return c
}

type partnerCampaign struct {
	campaignProgress
	DurationDays int              `json:"durationDays"`
	Revision     int64            `json:"revision"`
	Draft        *campaignContent `json:"draft,omitempty"`
}

type campaignEdit struct {
	DurationDays int              `json:"durationDays"`
	Revision     int64            `json:"revision"`
	Content      *campaignContent `json:"content,omitempty"`
	Draft        *campaignContent `json:"draft,omitempty"`
}

func registerPartnerCampaignRoutes(mux *http.ServeMux, jwt *auth.JWTService, db *sql.DB) {
	mux.HandleFunc("/api/v1/public/partner-products", partnerProductsHandler(db))
	mux.HandleFunc("/api/v1/public/partner-campaign", partnerCampaignHandler(db, false))
	mux.HandleFunc("/api/v1/admin/settings/partner-campaign", RequireCapabilities(jwt, "super_admin")(partnerCampaignHandler(db, true)))
}

func partnerCampaignHandler(db *sql.DB, admin bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		var edit *campaignEdit
		if admin && r.Method == http.MethodPut {
			edit = &campaignEdit{}
			decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10))
			decoder.DisallowUnknownFields()
			if decoder.Decode(edit) != nil || decoder.Decode(&struct{}{}) != io.EOF ||
				edit.DurationDays < 1 || edit.DurationDays > 365 || edit.Revision < 1 || (edit.Content != nil && edit.Draft != nil) {
				t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "تنظیمات کمپین معتبر نیست. مدت باید بین ۱ تا ۳۶۵ روز باشد."})
				return
			}
			if (edit.Content != nil && !edit.Content.normalize()) || (edit.Draft != nil && !edit.Draft.normalize()) {
				t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "متن، فهرست مزایا یا تلفن پشتیبانی معتبر نیست."})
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
			t01WriteJSON(w, http.StatusConflict, map[string]string{"error": "تنظیمات کمپین تغییر کرده است. اطلاعات را دوباره دریافت کنید."})
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if admin {
			t01WriteJSON(w, http.StatusOK, campaign)
		} else {
			t01WriteJSON(w, http.StatusOK, campaign.public())
		}
	}
}

// A registration and its capability grant commit together. The unique
// (user_id, capability) row retains its creation time on a second store,
// re-login or reactivation. Supplier team invitations are not registrations.
// Read the clock and both totals in one snapshot, including after an edit.
func loadPartnerCampaign(ctx context.Context, db *sql.DB, edit *campaignEdit) (partnerCampaign, error) {
	query := "SELECT started_at, duration_days, revision, content, draft_content FROM partner_campaign WHERE id=1"
	var args []any
	if edit != nil {
		// Existing duration-only clients leave the approved content untouched.
		var content, draft any
		if edit.Content != nil {
			encoded, err := json.Marshal(edit.Content)
			if err != nil {
				return partnerCampaign{}, err
			}
			content = string(encoded)
		}
		if edit.Draft != nil {
			encoded, err := json.Marshal(edit.Draft)
			if err != nil {
				return partnerCampaign{}, err
			}
			draft = string(encoded)
		}
		query = `UPDATE partner_campaign SET duration_days=$1, revision=revision+1,
			content=COALESCE($3::jsonb, content),
			draft_content=CASE WHEN $3::jsonb IS NOT NULL THEN NULL ELSE COALESCE($4::jsonb, draft_content) END
			WHERE id=1 AND revision=$2 RETURNING started_at, duration_days, revision, content, draft_content`
		args = []any{edit.DurationDays, edit.Revision, content, draft}
	}
	const totals = `), schedule AS (
		SELECT *, (started_at AT TIME ZONE 'Asia/Tehran')::date + duration_days AS end_date
		FROM campaign
	), period AS (
		SELECT *, end_date::timestamp AT TIME ZONE 'Asia/Tehran' AS ends_at
		FROM schedule
	)
	SELECT started_at, ends_at, duration_days, revision, statement_timestamp(),
	       LEAST(duration_days, GREATEST(0, end_date - (statement_timestamp() AT TIME ZONE 'Asia/Tehran')::date)),
	       sellers, suppliers, content, draft_content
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
	var content, draft []byte
	err := db.QueryRowContext(ctx, "WITH campaign AS ("+query+totals, args...).Scan(
		&c.StartedAt, &c.EndsAt, &c.DurationDays, &c.Revision, &c.ServerNow, &c.DaysRemaining, &sellers, &suppliers, &content, &draft)
	if err != nil {
		return partnerCampaign{}, err
	}
	if json.Unmarshal(content, &c.Content) != nil || !c.Content.normalize() {
		return partnerCampaign{}, errors.New("invalid campaign publication content")
	}
	if len(draft) != 0 && (json.Unmarshal(draft, &c.Draft) != nil || c.Draft == nil || !c.Draft.normalize()) {
		return partnerCampaign{}, errors.New("invalid campaign draft content")
	}
	c.SellerUnits, c.SupplierUnits = sellerUnits, supplierUnits
	c.SellerRemaining = max(0, sellerCapacity-sellers*sellerUnits)
	c.SupplierRemaining = max(0, supplierCapacity-suppliers*supplierUnits)
	c.SellerState = c.state(c.SellerRemaining, c.SellerUnits)
	c.SupplierState = c.state(c.SupplierRemaining, c.SupplierUnits)
	return c, nil
}
