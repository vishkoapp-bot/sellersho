package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/adguard"
	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

const (
	leadPath        = "/api/v1/public/partner-campaign/leads"
	eventPath       = "/api/v1/public/partner-campaign/events"
	adminLeadPath   = "/api/v1/admin/partner-campaign/leads"
	adminFunnelPath = "/api/v1/admin/partner-campaign/funnel"
)

func growthRoutes(db *sql.DB) (*http.ServeMux, *auth.JWTService) {
	mux := http.NewServeMux()
	jwt := auth.NewJWTService(uuid.NewString())
	registerPartnerCampaignRoutes(mux, jwt, db)
	registerPartnerGrowthRoutes(mux, jwt, db, adguard.New(uuid.NewString()), false)
	return mux, jwt
}

func TestPartnerGrowthRequiresSuperAdmin(t *testing.T) {
	mux, jwt := growthRoutes(testdb.NoConnections(t))
	for _, endpoint := range []struct{ method, path string }{
		{"GET", adminLeadPath}, {"PATCH", adminLeadPath}, {"GET", adminFunnelPath},
	} {
		campaignCall(t, mux, jwt, "", endpoint.method, endpoint.path, "", 401)
		for _, role := range []string{"customer", "seller", "supplier", "admin", "finance_specialist", "support_specialist"} {
			campaignCall(t, mux, jwt, role, endpoint.method, endpoint.path, "", 403)
		}
	}
	for _, path := range []string{leadPath, eventPath} {
		campaignCall(t, mux, jwt, "", "GET", path, "", 405)
	}
	campaignCall(t, mux, jwt, "super_admin", "POST", adminLeadPath, "", 405)
	campaignCall(t, mux, jwt, "super_admin", "PATCH", adminLeadPath, `{"status":"contacted"}`, 400)
	campaignCall(t, mux, jwt, "super_admin", "GET", adminLeadPath+"?limit=9999", "", 400)
	campaignCall(t, mux, jwt, "super_admin", "GET", adminLeadPath+"?status=unknown", "", 400)
	campaignCall(t, mux, jwt, "super_admin", "GET", adminFunnelPath+"?from=2026-12-30&through=2026-12-20", "", 400)
	campaignCall(t, mux, jwt, "super_admin", "GET", adminFunnelPath+"?device=unknown", "", 400)
}

func TestPartnerGrowthRejectsUnsafeInputBeforeStorage(t *testing.T) {
	mux, jwt := growthRoutes(testdb.NoConnections(t))
	meta := `"sessionId":"` + uuid.NewString() + `","page":"/join","role":"seller"`
	lead := `{` + meta + `,"mobile":"09121234567","consent":true}`
	for _, payload := range []string{
		"{}", lead + "{}", strings.Replace(lead, "true", "false", 1),
		strings.Replace(lead, "seller", "supplier", 1),
		strings.Replace(lead, "seller", "admin", 1),
		strings.Replace(lead, "/join", "/join?token=private", 1),
		strings.Replace(lead, "09121234567", "02121234567", 1),
		strings.Replace(lead, "09121234567", "0912+1234567", 1),
		strings.Replace(lead, "09121234567", "0912123456", 1),
		strings.Replace(lead, "09121234567", "۹۱۲۳۴۵۶۷۸۹۰۱۲", 1),
		strings.Replace(lead, "true", `true,"website":"bot"`, 1),
		strings.Replace(lead, "true", `true,"businessName":"<script>"`, 1),
		strings.Replace(lead, "true", `true,"token":"unexpected"`, 1),
		strings.Replace(lead, "true", `true,"campaignId":2`, 1),
		strings.Replace(lead, "true", `true,"utmSource":"`+strings.Repeat("a", 8200)+`"`, 1),
	} {
		campaignCall(t, mux, jwt, "", "POST", leadPath, payload, 400)
	}
	for _, event := range []string{"other", "lead_created", "otp_requested", "otp_verified", "signup_completed", "store_created", "first_product_added", "first_product_submitted", "first_product_approved", "first_order_paid"} {
		campaignCall(t, mux, jwt, "", "POST", eventPath, `{`+meta+`,"event":"`+event+`"}`, 400)
	}
	for _, extra := range []string{`"mobile":"09121234567"`, `"code":"1234"`, `"token":"not-accepted"`, `"device":"unknown"`, `"variant":"Z"`, `"ctaLocation":"09-12-13"`} {
		campaignCall(t, mux, jwt, "", "POST", eventPath, `{`+meta+`,"event":"landing_view",`+extra+`}`, 400)
	}
}

func TestPartnerLeadNormalizesNationalAndInternationalMobiles(t *testing.T) {
	for _, raw := range []string{"09812345678", "۹۸۱۲۳۴۵۶۷۸", "٠٠٩٨٩٨١٢٣٤٥٦٧٨", "+98 (981) 234-5678", "989812345678"} {
		if normalizePartnerMobile(raw) != "09812345678" {
			t.Error("incorrect normalization of an Iranian mobile prefix")
		}
	}
}

func TestPartnerSupplierLeadRejectsMissingBrandLetters(t *testing.T) {
	mux, jwt := growthRoutes(testdb.NoConnections(t))
	prefix := `{"sessionId":"` + uuid.NewString() + `","role":"supplier","page":"/become-supplier","mobile":"09121111821","consent":true,"businessName":"`
	for _, name := range []string{"12", "۱۲۳۴۵", "⭐️⭐️", "-----", "فروشگاه\\nدوم", "کانال ۰۹۱۲۱۲۳۴۵۶۷"} {
		campaignCall(t, mux, jwt, "", "POST", leadPath, prefix+name+`"}`, 400)
	}
}

func growthTestDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`
		CREATE TEMP TABLE partner_campaign_leads (LIKE public.partner_campaign_leads INCLUDING ALL);
		CREATE TEMP TABLE partner_campaign_contact_sms (LIKE public.partner_campaign_contact_sms INCLUDING ALL);
		CREATE TEMP TABLE partner_campaign_events (LIKE public.partner_campaign_events INCLUDING ALL);
		CREATE TEMP TABLE partner_campaign_attributions (LIKE public.partner_campaign_attributions INCLUDING ALL);
		CREATE TEMP TABLE ad_request_limits (LIKE public.ad_request_limits INCLUDING ALL)`); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestPartnerLeadQueuesConfirmationOnlyOnFirstConsentedSubmission(t *testing.T) {
	db := growthTestDB(t)
	defer db.Close()
	mux := http.NewServeMux()
	jwt := auth.NewJWTService(uuid.NewString())
	registerPartnerGrowthRoutes(mux, jwt, db, adguard.New(uuid.NewString()), true)
	body := `{"sessionId":"` + uuid.NewString() + `","page":"/join","role":"seller","mobile":"09121234567","consent":true}`
	campaignCall(t, mux, jwt, "", "POST", leadPath, strings.Replace(body, "true", "false", 1), 400)
	for i := 0; i < 2; i++ {
		campaignCall(t, mux, jwt, "", "POST", leadPath, body, 200)
	}
	var queued int
	if err := db.QueryRow(`SELECT count(*) FROM partner_campaign_contact_sms WHERE attempted_at IS NULL`).Scan(&queued); err != nil || queued != 1 {
		t.Fatalf("expected one queued confirmation: count=%d, error=%v", queued, err)
	}
}

func TestPartnerLeadConsentAttributionAndRetry(t *testing.T) {
	db := growthTestDB(t)
	mux, jwt := growthRoutes(db)
	sessionID := uuid.NewString()
	meta := `"page":"/join","role":"seller","sessionId":"` + sessionID + `","utmSource":"instagram","utmMedium":"social","utmCampaign":"آغاز","utmContent":"story","device":"mobile","variant":"B"`
	submit := func(payload string) {
		t.Helper()
		w := campaignCall(t, mux, jwt, "", "POST", leadPath, payload, 200)
		if w.Header().Get("Cache-Control") != "no-store" || strings.TrimSpace(w.Body.String()) != `{"success":true}` {
			t.Fatal("public response must never reveal an existing contact or its data")
		}
	}
	for _, mobile := range []string{"۰۹۱۲ ۱۲۳۴۵۶۷", "+٩٨٩١٢١٢٣٤٥٦٧", "09121234567"} {
		submit(`{` + meta + `,"consent":true,"mobile":"` + mobile + `"}`)
	}
	supplier := strings.Replace(meta, "seller", "supplier", 1)
	submit(`{` + supplier + `,"consent":true,"mobile":"00989121234567","businessName":"فروشگاه یک"}`)
	list := func(status string) (string, int) {
		t.Helper()
		w := campaignCall(t, mux, jwt, "super_admin", "GET", adminLeadPath+"?status="+status+"&limit=1&offset=0", "", 200)
		var result struct {
			Leads []struct{ ID, Mobile, BusinessName, Role, UTMSource, UTMMedium, UTMCampaign, UTMContent, Page, CreatedAt, ConsentedAt, UpdatedAt, Status string }
			Total int
		}
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || len(result.Leads) != 1 || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("missing protected lead page")
		}
		l := result.Leads[0]
		if l.Mobile != "09121234567" || l.Page != "/join" || l.UTMSource != "instagram" || l.UTMMedium != "social" || l.UTMCampaign != "آغاز" || l.UTMContent != "story" || l.ConsentedAt == "" || l.CreatedAt == "" || l.UpdatedAt == "" || l.Status != status || l.Role != "supplier" || l.BusinessName != "فروشگاه یک" {
			t.Fatal("lead missing consent, normalized details or attribution")
		}
		return l.ID, result.Total
	}
	id, total := list("new")
	if total != 2 {
		t.Fatalf("one lead per campaign, role and normalized number, got %d", total)
	}
	campaignCall(t, mux, jwt, "super_admin", "PATCH", adminLeadPath, `{"id":"`+id+`","status":"contacted"}`, 200)
	submit(`{` + supplier + `,"consent":true,"mobile":"09121234567","businessName":"برند دوم"}`)
	if _, total := list("contacted"); total != 1 {
		t.Fatal("a retry must never reset follow-up status or replace contact details")
	}
	var users, events int
	if err := db.QueryRow(`SELECT (SELECT count(*) FROM users WHERE mobile='09121234567'),(SELECT count(*) FROM partner_campaign_events WHERE event='lead_created')`).Scan(&users, &events); err != nil || users != 0 || events != 2 {
		t.Fatalf("lead creation must not create users, duplicate success events or expose phone numbers: users=%d events=%d err=%v", users, events, err)
	}
}

func TestPartnerGrowthPublicEventsAreAnonymousAndIdempotent(t *testing.T) {
	db := growthTestDB(t)
	mux, jwt := growthRoutes(db)
	session := uuid.NewString()
	meta := `{"sessionId":"` + session + `","role":"seller","page":"/become-seller","variant":"D","ctaLocation":"hero","device":"tablet","utmSource":"شبکه اجتماعی","utmMedium":"۰۹۱۲۱۲۳۴۵۶۷","utmCampaign":"bearer test","utmContent":"1234","event":"`
	for _, event := range []string{"landing_view", "hero_cta_click", "secondary_cta_click", "role_selected", "how_it_works_viewed", "profit_calculator_used", "product_showcase_viewed", "product_demo_viewed", "product_selected", "dashboard_demo_opened", "comparison_viewed", "campaign_viewed", "campaign_cta_clicked", "faq_opened", "lead_form_started", "signup_started"} {
		for range 2 {
			campaignCall(t, mux, jwt, "", "POST", eventPath, meta+event+`"}`, 200)
		}
	}
	var count int
	err := db.QueryRow(`SELECT count(*) FROM partner_campaign_events e WHERE role='seller' AND variant='D' AND device='tablet'
	    AND cta_location='hero' AND utm_source='شبکه اجتماعی' AND utm_medium='' AND utm_campaign='' AND utm_content=''
	    AND strpos(row_to_json(e)::text,$1)=0`, session).Scan(&count)
	if err != nil || count != 16 {
		t.Fatalf("wanted 16 unique anonymized interactions, got %d err=%v", count, err)
	}
}

func TestPartnerLeadRateLimitAndRetryAfter(t *testing.T) {
	db := growthTestDB(t)
	mux, jwt := growthRoutes(db)
	payload := `{"sessionId":"` + uuid.NewString() + `","page":"/join","role":"seller","mobile":"09121230009","consent":true}`
	for range 5 {
		campaignCall(t, mux, jwt, "", "POST", leadPath, payload, 200)
	}
	w := campaignCall(t, mux, jwt, "", "POST", leadPath, payload, 429)
	if w.Header().Get("Retry-After") == "" || strings.Contains(w.Body.String(), "09121230009") {
		t.Fatal("rate limit must give a safe retry time without echoing contact data")
	}
}

func TestPartnerFunnelCountsDistinctSessionsPerRole(t *testing.T) {
	f := journeyDB(t)
	mux, jwt := f.mux, f.jwt
	visit := func(id, role, page, event string) {
		t.Helper()
		campaignCall(t, mux, jwt, "", "POST", eventPath, `{"sessionId":"`+id+`","role":"`+role+`","page":"`+page+`","event":"`+event+`","utmSource":"story","utmCampaign":"winter","device":"mobile"}`, 200)
	}
	session := uuid.NewString()
	visit(session, "general", "/join", "landing_view")
	visit(session, "seller", "/join", "role_selected")
	visit(session, "seller", "/become-seller", "landing_view")
	visit(session, "seller", "/become-seller", "hero_cta_click")
	visit(session, "seller", "/become-seller", "campaign_cta_clicked")
	visit(session, "seller", "/become-seller", "signup_started")
	visit(uuid.NewString(), "seller", "/become-seller", "signup_started")
	visit(uuid.NewString(), "supplier", "/become-supplier", "landing_view")
	read := func(filter string) map[string][]partnerStage {
		t.Helper()
		w := campaignCall(t, mux, jwt, "super_admin", "GET", adminFunnelPath+filter, "", 200)
		var data map[string][]partnerStage
		if err := json.Unmarshal(w.Body.Bytes(), &data); err != nil || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("invalid funnel result")
		}
		return data
	}
	data := read("")
	if data["general"][0].Count != 1 || data["general"][1].Count != 1 ||
		data["seller"][0].Count != 1 || data["seller"][1].Count != 1 ||
		data["seller"][2].Count != 2 || data["seller"][2].Previous != 1 || data["seller"][2].Progressed != 1 ||
		data["supplier"][0].Count != 1 || data["supplier"][1].Count != 0 {
		t.Fatalf("wrong role/session counts: %+v", data)
	}
	filtered := read("?role=seller&device=mobile&source=story&campaign=winter")
	if filtered["seller"][2].Count != 2 || filtered["supplier"][0].Count != 0 || filtered["general"][0].Count != 0 {
		t.Fatal("report filters did not isolate the selected segment")
	}
	if read("?through=2000-01-01")["seller"][2].Count != 0 || read("?source=search")["seller"][2].Count != 0 {
		t.Fatal("unmatched date/source returned campaign sessions")
	}
}

func TestPartnerGrowthSchemaRoundTrip(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec("CREATE SCHEMA partner_growth_test; SET LOCAL search_path=partner_growth_test,public"); err != nil {
		t.Fatal(err)
	}
	for _, step := range []struct {
		direction string
		want      int
	}{{"up", 3}, {"down", 0}} {
		migration, err := os.ReadFile("../../migrations/202612200003_partner_growth." + step.direction + ".sql")
		if err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		if _, err := tx.Exec(string(migration)); err != nil {
			t.Fatal(err)
		}
		t.Logf("disposable %s in %s", step.direction, time.Since(start))
		var count int
		if err := tx.QueryRow(`SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema()
			AND table_name IN ('partner_campaign_leads','partner_campaign_events','partner_campaign_attributions')`).Scan(&count); err != nil || count != step.want {
			t.Fatalf("%s left %d objects, want %d: %v", step.direction, count, step.want, err)
		}
	}
}

func TestPartnerPrivacySignalsPreserveOnlyRequestedContact(t *testing.T) {
	for _, header := range []string{"DNT", "Sec-GPC"} {
		t.Run(header, func(t *testing.T) {
			db := growthTestDB(t)
			mux, _ := growthRoutes(db)
			meta := `{"sessionId":"` + uuid.NewString() + `","role":"seller","page":"/join","utmSource":"campaign",`
			for path, body := range map[string]string{
				eventPath: meta + `"event":"signup_started"}`,
				leadPath:  meta + `"mobile":"09121111781","consent":true}`,
			} {
				req := httptest.NewRequest("POST", path, strings.NewReader(body))
				req.Header.Set(header, "1")
				w := httptest.NewRecorder()
				mux.ServeHTTP(w, req)
				if w.Code != 200 {
					t.Fatalf("privacy setting blocked caller, status %d", w.Code)
				}
			}
			var leads, events int
			if err := db.QueryRow(`SELECT (SELECT count(*) FROM partner_campaign_leads WHERE utm_source='' AND consented_at IS NOT NULL),
				(SELECT count(*) FROM partner_campaign_events)`).Scan(&leads, &events); err != nil || leads != 1 || events != 0 {
				t.Fatalf("privacy signals must suppress attribution, leads=%d events=%d err=%v", leads, events, err)
			}
		})
	}
}

func TestPartnerLeadRollsBackIfSuccessEventFails(t *testing.T) {
	db := growthTestDB(t)
	mux, jwt := growthRoutes(db)
	body := `{"sessionId":"` + uuid.NewString() + `","page":"/join","role":"seller","mobile":"09121111782","consent":true}`
	if _, err := db.Exec("ALTER TABLE partner_campaign_events ADD CONSTRAINT reject_test_events CHECK (false)"); err != nil {
		t.Fatal(err)
	}
	w := campaignCall(t, mux, jwt, "", "POST", leadPath, body, 500)
	if strings.Contains(w.Body.String(), "09121111782") {
		t.Fatal("failed lead response exposed contact data")
	}
	var count int
	if err := db.QueryRow("SELECT count(*) FROM partner_campaign_leads").Scan(&count); err != nil || count != 0 {
		t.Fatal("failed submission left an untracked lead")
	}
	if _, err := db.Exec("ALTER TABLE partner_campaign_events DROP CONSTRAINT reject_test_events"); err != nil {
		t.Fatal(err)
	}
	campaignCall(t, mux, jwt, "", "POST", leadPath, body, 200)
}
