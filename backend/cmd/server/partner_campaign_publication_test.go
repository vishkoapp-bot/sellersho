package main

import (
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

func TestPartnerCampaignPublication(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	exec := func(q string) {
		t.Helper()
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	exec(`CREATE TEMP TABLE partner_campaign (LIKE public.partner_campaign INCLUDING ALL);
		INSERT INTO partner_campaign(id,started_at) VALUES(1,now()+interval '2 days');
		CREATE TEMP TABLE user_capabilities (
			user_id int, capability text, source_type text, created_at timestamptz NOT NULL DEFAULT now(),
			UNIQUE (user_id,capability)
		)`)
	mux := http.NewServeMux()
	jwt := auth.NewJWTService(uuid.NewString())
	registerPartnerCampaignRoutes(mux, jwt, db)
	type response struct {
		ServerNow, StartedAt, EndsAt                 time.Time
		SellerState, SupplierState                   string
		SellerRemaining, SupplierRemaining, Revision int
		Content                                      struct {
			Title, About, SupportPhone, SupplierCommission, SupplierSettlement string
			OperationsImage, OperationsCaption, PrivacyNotice, ReturnsPolicy   string
			SellerBenefits, SupplierBenefits                                   []string
		}
		Draft *struct{ Title, About string }
	}
	call := func(role, body string) response {
		t.Helper()
		method, path := "GET", publicCampaignPath
		if role != "" {
			path = adminCampaignPath
		}
		if body != "" {
			method = "PUT"
		}
		w := campaignCall(t, mux, jwt, role, method, path, body, 200)
		var result response
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	initial := call("", "")
	if initial.ServerNow.IsZero() || !initial.ServerNow.Before(initial.StartedAt) ||
		initial.SellerState != "upcoming" || initial.SupplierState != "upcoming" {
		t.Fatal("future campaign needs an explicit upcoming state based on the server clock")
	}
	if initial.Content.SellerBenefits == nil || initial.Content.SupplierBenefits == nil ||
		len(initial.Content.SellerBenefits)+len(initial.Content.SupplierBenefits) != 0 || initial.Content.SupportPhone != "" {
		t.Fatal("unset campaign must return empty benefit lists and no default phone")
	}
	draft := call("super_admin", `{"durationDays":10,"revision":1,"draft":{"title":"پیش‌نویس","about":"فقط برای بازبینی"}}`)
	if draft.Draft == nil || draft.Draft.Title != "پیش‌نویس" || draft.Revision != 2 || draft.Content.About != "" {
		t.Fatal("draft must save separately from the published content")
	}
	if public := call("", ""); public.Draft != nil || public.Content.About != "" {
		t.Fatal("public settings exposed a draft")
	}
	campaignCall(t, mux, jwt, "super_admin", "PUT", adminCampaignPath,
		`{"durationDays":10,"revision":1,"draft":{"title":"ویرایش قدیمی"}}`, 409)
	if refreshed := call("super_admin", ""); refreshed.Draft == nil || refreshed.Draft.About != "فقط برای بازبینی" {
		t.Fatal("the conflict must preserve the saved draft")
	}
	edit := `{"durationDays":10,"revision":2,"content":{
		"title":"راه‌اندازی","about":"  دربارهٔ همکاری  ","supportPhone":"۰۲۱۱۲۳۴۵۶۷۸",
		"sellerBenefits":[" آموزش فروش "],"supplierBenefits":["آموزش عرضه"],
		"supplierCommission":"شرایط کارمزد","supplierSettlement":"شرایط تسویه",
        "operationsImage":"/static/uploads/banners/warehouse_2.webp","operationsCaption":" بسته‌بندی کالا ",
        "privacyNotice":"رضایت برای تماس","returnsPolicy":"مراحل پیگیری مرجوعی"}}`
	saved := call("super_admin", edit)
	if saved.Revision != 3 || saved.Draft != nil || len(saved.Content.SellerBenefits) != 1 || saved.Content.SellerBenefits[0] != "آموزش فروش" ||
		len(saved.Content.SupplierBenefits) != 1 || saved.Content.SupplierBenefits[0] != "آموزش عرضه" {
		t.Fatal("admin edit must return the saved copy including unpublished benefits")
	}
	campaignCall(t, mux, jwt, "super_admin", "PUT", adminCampaignPath, edit, 409)
	for _, role := range []string{"", "super_admin"} {
		v := call(role, "")
		if v.Content.About != "دربارهٔ همکاری" || v.Content.SupportPhone != "02112345678" ||
			v.Content.SupplierCommission != "شرایط کارمزد" || v.Content.SupplierSettlement != "شرایط تسویه" ||
			v.Content.OperationsImage != "/static/uploads/banners/warehouse_2.webp" || v.Content.OperationsCaption != "بسته‌بندی کالا" ||
			v.Content.PrivacyNotice != "رضایت برای تماس" || v.Content.ReturnsPolicy != "مراحل پیگیری مرجوعی" {
			t.Fatal("evergreen terms and support must be independent from campaign dates")
		}
		if role == "" && (v.Content.Title != "" || len(v.Content.SellerBenefits)+len(v.Content.SupplierBenefits) != 0 || v.Revision != 0) {
			t.Fatal("future promotions and admin revision must not be public")
		}
	}
	exec(`UPDATE partner_campaign SET started_at=now()-interval '1 hour'`)
	call("super_admin", `{"durationDays":14,"revision":3}`)
	open := call("", "")
	if open.SellerState != "active" || open.SupplierState != "active" || open.Content.Title != "راه‌اندازی" ||
		len(open.Content.SellerBenefits) != 1 || len(open.Content.SupplierBenefits) != 1 ||
		open.ServerNow.Before(open.StartedAt) || !open.ServerNow.Before(open.EndsAt) {
		t.Fatal("duration-only edit must preserve published copy during the active window")
	}
	exec(`INSERT INTO user_capabilities SELECT i,'supplier','supplier_registration' FROM generate_series(1,74)i`)
	oneFull := call("", "")
	if oneFull.SupplierRemaining != 10 || oneFull.SupplierState != "full" || oneFull.SellerState != "active" ||
		len(oneFull.Content.SupplierBenefits) != 0 || len(oneFull.Content.SellerBenefits) != 1 {
		t.Fatal("ten units cannot fund another supplier registration, seller offer must stay active")
	}
	exec(`INSERT INTO user_capabilities SELECT i,'seller','store_ownership' FROM generate_series(1,1428)i`)
	allFull := call("", "")
	if allFull.SellerRemaining != 20 || allFull.SellerState != "full" || allFull.Content.Title != "" ||
		len(allFull.Content.SellerBenefits)+len(allFull.Content.SupplierBenefits) != 0 {
		t.Fatal("residual seller units cannot fund a registration or keep benefits visible")
	}
	exec(`UPDATE partner_campaign SET started_at=now()-interval '16 days';
		INSERT INTO user_capabilities SELECT 2000,'seller','store_ownership',
			((started_at AT TIME ZONE 'Asia/Tehran')::date + duration_days)::timestamp AT TIME ZONE 'Asia/Tehran'
		FROM partner_campaign`)
	ended := call("", "")
	if ended.SellerState != "ended" || ended.SupplierState != "ended" || ended.SellerRemaining != 50000 ||
		ended.Content.Title != "" || len(ended.Content.SellerBenefits)+len(ended.Content.SupplierBenefits) != 0 ||
		ended.Content.About == "" || ended.ServerNow.Before(ended.EndsAt) {
		t.Fatal("exclusive Tehran deadline must stop counts and promotional claims, not remove support")
	}
	if admin := call("super_admin", ""); len(admin.Content.SupplierBenefits) != 1 || admin.Revision != 4 {
		t.Fatal("public filtering must never erase the administrator's settings")
	}
	cleared := call("super_admin", `{"durationDays":14,"revision":4,"content":{}}`)
	if cleared.Content.About != "" || cleared.Content.Title != "" || len(cleared.Content.SellerBenefits) != 0 {
		t.Fatal("an explicit empty content object should unpublish previously saved copy")
	}
}

func TestPartnerCampaignRejectsUnsafeContent(t *testing.T) {
	mux := http.NewServeMux()
	jwt := auth.NewJWTService(uuid.NewString())
	registerPartnerCampaignRoutes(mux, jwt, testdb.NoConnections(t))
	for _, content := range []string{
		`"title":"<script>"`, `"about":"https://example.invalid"`, `"supportPhone":"0911"`,
		`"privacyNotice":"javascript:alert(1)"`, `"returnsPolicy":"<p>"`,
		`"operationsImage":"https://example.invalid/image.webp","operationsCaption":"caption"`,
		`"operationsImage":"/static/uploads/stores/image.webp","operationsCaption":"caption"`,
		`"operationsImage":"/static/uploads/banners/image.webp"`, `"operationsCaption":"caption"`,
		`"operationsImage":"/static/uploads/banners/image.webp","operationsCaption":"<p>"`,
		`"supportPhone":"tel:02112345678"`, `"sellerBenefits":[" "]`, `"sellerBenefits":["a"," a "]`,
		`"supplierBenefits":["1","2","3","4","5","6","7"]`, `"supplierCommission":"@name"`,
		`"supplierSettlement":"javascript:alert(1)"`, `"title":"` + strings.Repeat("ت", 101) + `"`,
		`"about":"` + strings.Repeat("ف", 501) + `"`, `"sellerBenefits":["` + strings.Repeat("a", 161) + `"]`,
		`"supplierBenefits":["two\nlines"]`, `"supplierBenefits":[null]`, `"sellerState":"active"`,
	} {
		campaignCall(t, mux, jwt, "super_admin", "PUT", adminCampaignPath,
			`{"durationDays":14,"revision":1,"content":{`+content+`}}`, 400)
	}
}

func TestPartnerCampaignCopyMigrationReplayAndRollback(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`CREATE TEMP TABLE partner_campaign AS
		SELECT id,started_at,duration_days,revision FROM public.partner_campaign WHERE id=1;
		UPDATE partner_campaign SET duration_days=25, revision=9`); err != nil {
		t.Fatal(err)
	}
	run := func(direction string) {
		t.Helper()
		statement, err := os.ReadFile("../../migrations/202612200002_partner_campaign_content." + direction + ".sql")
		if err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		if _, err := db.Exec(string(statement)); err != nil {
			t.Fatal(err)
		}
		t.Logf("campaign copy %s on disposable database: %s", direction, time.Since(start))
	}
	var n int
	run("up")
	if err := db.QueryRow(`SELECT count(*) FROM partner_campaign WHERE id=1 AND jsonb_typeof(content)='object'`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("campaign migration postcondition failed: %v", err)
	}
	if _, err := db.Exec(`UPDATE partner_campaign SET content='{"title":"saved"}'`); err != nil {
		t.Fatal(err)
	}
	run("up")
	if err := db.QueryRow(`SELECT count(*) FROM partner_campaign WHERE content->>'title'='saved'`).Scan(&n); err != nil || n != 1 {
		t.Fatal("replaying the migration must retain approved copy")
	}
	run("down")
	if err := db.QueryRow(`SELECT count(*) FROM partner_campaign p JOIN public.partner_campaign original USING(id)
		WHERE p.started_at=original.started_at AND p.duration_days=25 AND p.revision=9 AND NOT (to_jsonb(p) ? 'content')`).Scan(&n); err != nil || n != 1 {
		t.Fatal("rollback must remove only the optional copy and retain the existing clock and revision")
	}
}
