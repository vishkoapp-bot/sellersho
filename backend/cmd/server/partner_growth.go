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
	"unicode"

	"github.com/drup/platform/internal/adguard"
	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/contentpolicy"
	"github.com/drup/platform/internal/phone"
	"github.com/google/uuid"
)

type partnerGrowth struct {
	db       *sql.DB
	guard    *adguard.Service
	queueSMS bool
}

func registerPartnerGrowthRoutes(mux *http.ServeMux, jwt *auth.JWTService, db *sql.DB, guard *adguard.Service, queueSMS bool) {
	g := partnerGrowth{db: db, guard: guard, queueSMS: queueSMS}
	mux.HandleFunc("/api/v1/public/partner-campaign/leads", g.createLead)
	mux.HandleFunc("/api/v1/public/partner-campaign/events", OptionalAuthMiddleware(jwt, g.recordEvent))
	mux.HandleFunc("/api/v1/seller/partner-campaign/shared-store", RequireCapabilities(jwt, "seller")(g.recordStoreShare))
	admin := RequireCapabilities(jwt, "super_admin")
	mux.HandleFunc("/api/v1/admin/partner-campaign/leads", admin(g.adminLeads))
	mux.HandleFunc("/api/v1/admin/partner-campaign/funnel", admin(g.adminFunnel))
}

func (g partnerGrowth) recordStoreShare(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !t01MethodOnly(w, r, http.MethodPost) || t01DBNil(w, g.db) {
		return
	}
	if !partnerTrackingDisabled(r) {
		_, err := g.db.ExecContext(r.Context(), `UPDATE partner_campaign_attributions
		    SET first_store_link_shared_at=now()
		    WHERE user_id=$1 AND role='seller' AND campaign_id=1
		      AND first_store_buyable_at IS NOT NULL AND first_store_link_shared_at IS NULL`, t01ClaimsUserID(r))
		if err != nil {
			writeInternalError(w, err)
			return
		}
	}
	partnerSuccess(w)
}

type partnerMeta struct {
	SessionID   string `json:"sessionId"`
	Role        string `json:"role"`
	Page        string `json:"page"`
	CTALocation string `json:"ctaLocation"`
	Variant     string `json:"variant"`
	Device      string `json:"device"`
	UTMSource   string `json:"utmSource"`
	UTMMedium   string `json:"utmMedium"`
	UTMCampaign string `json:"utmCampaign"`
	UTMContent  string `json:"utmContent"`
}

var (
	partnerLocation = regexp.MustCompile(`^[a-z][a-z_]{0,31}$`)
	partnerTag      = regexp.MustCompile(`^[\p{L}\p{M}\p{N}\x{200c} ._-]{1,96}$`)
	privateTag      = regexp.MustCompile(`(?i)(?:bearer|token|password|api[_. -]?key|otp|session|secret)|^[\p{N} ._-]{4,}$|[a-z0-9]{25,}|(?:\p{N}[ ._\x{200c}-]*){7}`)
	partnerMobile   = regexp.MustCompile(`^(?:0|(?:\+|00)?98)?9[0-9]{9}$`)
	partnerBusiness = regexp.MustCompile(`^[\p{L}\p{N}\p{M}\x{200c}() ._-]{2,100}$`)
)

// An unsafe referral tag should never prevent a genuine guide request.
func safePartnerTag(value string) string {
	value = strings.TrimSpace(value)
	if !partnerTag.MatchString(value) || privateTag.MatchString(value) || !contentpolicy.ValidText(value, 96) {
		return ""
	}
	return value
}

func partnerSessionHash(id string) string {
	parsed, err := uuid.Parse(id)
	if err != nil || parsed.Version() != 4 || parsed.Variant() != uuid.RFC4122 || parsed.String() != id {
		return ""
	}
	return t01HashToken("partner:" + id)
}

func (m *partnerMeta) normalizeAndValidate() bool {
	m.SessionID = partnerSessionHash(m.SessionID)
	if m.SessionID == "" || (m.Role != "general" && m.Role != "seller" && m.Role != "supplier") {
		return false
	}
	switch m.Page {
	case "/", "/join", "/become-seller", "/become-supplier":
	default:
		return false
	}
	switch m.Device {
	case "", "mobile", "tablet", "desktop":
	default:
		return false
	}
	if m.Variant == "" {
		m.Variant = "A"
	}
	if len(m.Variant) != 1 || !strings.Contains("ABCD", m.Variant) {
		return false
	}
	if m.CTALocation != "" && !partnerLocation.MatchString(m.CTALocation) {
		return false
	}
	m.UTMSource = safePartnerTag(m.UTMSource)
	m.UTMMedium = safePartnerTag(m.UTMMedium)
	m.UTMCampaign = safePartnerTag(m.UTMCampaign)
	m.UTMContent = safePartnerTag(m.UTMContent)
	return true
}

func readPartnerBody(w http.ResponseWriter, r *http.Request, value any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	return decoder.Decode(value) == nil && decoder.Decode(new(any)) == io.EOF
}

func partnerBadRequest(w http.ResponseWriter) {
	t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "اطلاعات ارسالی معتبر نیست. اطلاعات فرم را بررسی کنید."})
}

func partnerSuccess(w http.ResponseWriter) {
	t01WriteJSON(w, http.StatusOK, map[string]bool{"success": true})
}

// The ad worker already expires these counters. HMAC keys are purpose-scoped
// and the trusted proxy policy is shared with the existing traffic endpoints.
func (g partnerGrowth) allow(w http.ResponseWriter, r *http.Request, kind, identity string, ipLimit, identityLimit int) bool {
	if t01DBNil(w, g.db) {
		return false
	}
	for _, counter := range []struct {
		key   string
		limit int
	}{
		{"ip:" + adClientIP(r), ipLimit}, {"id:" + identity, identityLimit},
	} {
		key := g.guard.Hash("partner:" + kind + ":" + counter.key)
		var count int
		err := g.db.QueryRowContext(r.Context(), `INSERT INTO ad_request_limits(identity_key,bucket,count)
          VALUES($1,date_trunc('minute',now()),1)
          ON CONFLICT (identity_key,bucket) DO UPDATE SET count=ad_request_limits.count+1
          WHERE ad_request_limits.count<$2 RETURNING count`, key, counter.limit).Scan(&count)
		if errors.Is(err, sql.ErrNoRows) {
			w.Header().Set("Retry-After", "60")
			t01WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "تعداد درخواست‌ها زیاد است. یک دقیقه دیگر دوباره تلاش کنید."})
			return false
		}
		if err != nil {
			writeInternalError(w, err)
			return false
		}
	}
	return true
}

func normalizePartnerMobile(raw string) string {
	value := strings.NewReplacer(" ", "", "-", "", "(", "", ")", "").Replace(normalizePersianDigits(strings.TrimSpace(raw)))
	if !partnerMobile.MatchString(value) {
		return ""
	}
	// A ten-digit local 98x prefix is part of the mobile itself.
	if len(value) == 10 {
		return "0" + value
	}
	return phone.Normalize(strings.TrimPrefix(value, "00"))
}

func partnerTrackingDisabled(r *http.Request) bool {
	return r.Header.Get("DNT") == "1" || r.Header.Get("Sec-GPC") == "1"
}

func (g partnerGrowth) createLead(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !t01MethodOnly(w, r, http.MethodPost) {
		return
	}
	var req struct {
		partnerMeta
		Mobile       string `json:"mobile"`
		BusinessName string `json:"businessName"`
		Consent      bool   `json:"consent"`
		Website      string `json:"website"`
	}
	if !readPartnerBody(w, r, &req) || !req.normalizeAndValidate() || req.Role == "general" || !req.Consent || req.Website != "" {
		partnerBadRequest(w)
		return
	}
	mobile := normalizePartnerMobile(req.Mobile)
	name := strings.TrimSpace(req.BusinessName)
	if mobile == "" || (req.Role == "seller" && name != "") ||
		(req.Role == "supplier" && (!partnerBusiness.MatchString(name) || !strings.ContainsFunc(name, unicode.IsLetter) || !contentpolicy.ValidText(name, 100))) {
		partnerBadRequest(w)
		return
	}
	if !g.allow(w, r, "lead", mobile, 20, 5) {
		return
	}
	track := !partnerTrackingDisabled(r)
	if !track {
		req.UTMSource, req.UTMMedium, req.UTMCampaign, req.UTMContent = "", "", "", ""
	}
	// Only the winning insert can create a success event. The same response
	// for retries and first submissions prevents phone number enumeration.
	_, err := g.db.ExecContext(r.Context(), `WITH created AS (
        INSERT INTO partner_campaign_leads(role,mobile,business_name,page,utm_source,utm_medium,utm_campaign,utm_content,consented_at)
        VALUES ($2,$12,$13,$4,$8,$9,$10,$11,now())
        ON CONFLICT(campaign_id,role,mobile) DO NOTHING RETURNING id
    ), queued AS (
        INSERT INTO partner_campaign_contact_sms(lead_id) SELECT id FROM created WHERE $15
    ) `+insertPartnerEvent+` FROM created WHERE $14 ON CONFLICT DO NOTHING`,
		append(req.eventArgs("lead_created"), mobile, name, track, g.queueSMS)...)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	partnerSuccess(w)
}

const insertPartnerEvent = `INSERT INTO partner_campaign_events
    (session_hash,role,event,page,cta_location,variant,device,utm_source,utm_medium,utm_campaign,utm_content)
    SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11`

func (m partnerMeta) eventArgs(event string) []any {
	return []any{m.SessionID, m.Role, event, m.Page, m.CTALocation, m.Variant, m.Device, m.UTMSource, m.UTMMedium, m.UTMCampaign, m.UTMContent}
}

func publicPartnerEvent(name string) bool {
	switch name {
	case "landing_view", "hero_cta_click", "secondary_cta_click", "role_selected", "how_it_works_viewed",
		"profit_calculator_used", "product_showcase_viewed", "product_demo_viewed", "product_selected",
		"dashboard_demo_opened", "comparison_viewed", "campaign_viewed", "campaign_cta_clicked", "faq_opened",
		"lead_form_started", "signup_started":
		return true
	}
	return false
}

func (g partnerGrowth) recordEvent(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !t01MethodOnly(w, r, http.MethodPost) {
		return
	}
	var req struct {
		partnerMeta
		Event string `json:"event"`
	}
	if !readPartnerBody(w, r, &req) || !req.normalizeAndValidate() || !publicPartnerEvent(req.Event) {
		partnerBadRequest(w)
		return
	}
	if partnerTrackingDisabled(r) {
		partnerSuccess(w)
		return
	}
	if !g.allow(w, r, "event", req.SessionID, 240, 60) {
		return
	}
	if err := g.saveEvent(r.Context(), req.partnerMeta, req.Event, t01ClaimsUserID(r)); err != nil {
		writeInternalError(w, err)
		return
	}
	partnerSuccess(w)
}

func (g partnerGrowth) saveEvent(ctx context.Context, m partnerMeta, event, userID string) error {
	// An existing customer can start a store without another login. Only
	// refreshed server claims can bind this session to an account.
	if event == "signup_started" && m.Role == "seller" && userID != "" {
		_, err := g.db.ExecContext(ctx, `WITH recorded AS (`+insertPartnerEvent+` ON CONFLICT DO NOTHING)
			INSERT INTO partner_campaign_attributions(session_hash,role,user_id)
			VALUES ($1,$2,$12) ON CONFLICT DO NOTHING`, append(m.eventArgs(event), userID)...)
		return err
	}
	_, err := g.db.ExecContext(ctx, insertPartnerEvent+` ON CONFLICT DO NOTHING`, m.eventArgs(event)...)
	return err
}
