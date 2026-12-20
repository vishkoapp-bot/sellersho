package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

const publicCampaignPath = "/api/v1/public/partner-campaign"
const adminCampaignPath = "/api/v1/admin/settings/partner-campaign"

func campaignCall(t *testing.T, mux *http.ServeMux, jwt *auth.JWTService, role, method, path, body string, want int) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if role != "" {
		token, err := jwt.GenerateToken(uuid.NewString(), "", "", role, time.Minute)
		if err != nil {
			t.Fatal(err)
		}
		r.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != want {
		t.Fatalf("%s %s as %s got %d, want %d", method, path, role, w.Code, want)
	}
	return w
}

func TestPartnerCampaignAccessAndValidation(t *testing.T) {
	mux := http.NewServeMux()
	jwt := auth.NewJWTService(uuid.NewString())
	registerPartnerCampaignRoutes(mux, jwt, testdb.NoConnections(t))
	for _, method := range []string{"GET", "PUT"} {
		campaignCall(t, mux, jwt, "", method, adminCampaignPath, "", 401)
		for _, role := range []string{"customer", "seller", "supplier", "admin", "finance_specialist"} {
			campaignCall(t, mux, jwt, role, method, adminCampaignPath, "", 403)
		}
	}
	campaignCall(t, mux, jwt, "", "PUT", publicCampaignPath, "", 405)
	campaignCall(t, mux, jwt, "super_admin", "POST", adminCampaignPath, "", 405)
	for _, body := range []string{
		`{}`, `{"durationDays":0,"revision":1}`, `{"durationDays":366,"revision":1}`,
		`{"durationDays":10.2,"revision":1}`, `{"durationDays":10}`, `{"durationDays":5,"revision":1,"sellerRemaining":7}`,
		`{"durationDays":10,"revision":1} {}`,
	} {
		campaignCall(t, mux, jwt, "super_admin", "PUT", adminCampaignPath, body, 400)
	}
}

func TestPartnerCampaignRegistrationWindow(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	exec := func(stmt string) {
		t.Helper()
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	exec(`CREATE TEMP TABLE partner_campaign (LIKE public.partner_campaign INCLUDING ALL);
		INSERT INTO partner_campaign(id) VALUES(1);
		CREATE TEMP TABLE user_capabilities (
			user_id int, capability text, source_type text, created_at timestamptz NOT NULL DEFAULT now(),
			UNIQUE (user_id,capability)
		)`)
	mux := http.NewServeMux()
	jwt := auth.NewJWTService(uuid.NewString())
	registerPartnerCampaignRoutes(mux, jwt, db)
	read := func(admin bool, body string) partnerCampaign {
		t.Helper()
		role, method, path := "", "GET", publicCampaignPath
		if admin {
			role, path = "super_admin", adminCampaignPath
		}
		if body != "" {
			method = "PUT"
		}
		w := campaignCall(t, mux, jwt, role, method, path, body, 200)
		var c partnerCampaign
		if err := json.Unmarshal(w.Body.Bytes(), &c); err != nil {
			t.Fatal(err)
		}
		if w.Header().Get("Cache-Control") != "no-store" || (!admin && (c.Revision != 0 || c.DurationDays != 0)) {
			t.Fatal("unexpected public metadata")
		}
		return c
	}
	start := read(true, "")
	if start.SellerRemaining != 50000 || start.SupplierRemaining != 10000 || start.DaysRemaining != 10 || start.DurationDays != 10 || start.Revision != 1 {
		t.Fatalf("wrong initial campaign: %+v", start)
	}
	tehran := time.FixedZone("Tehran", 12600)
	year, month, day := start.StartedAt.In(tehran).Date()
	if !start.EndsAt.Equal(time.Date(year, month, day+10, 0, 0, 0, 0, tehran)) {
		t.Fatal("wrong Tehran deadline")
	}
	exec(`INSERT INTO user_capabilities VALUES
		(1,'seller','store_ownership',now()-interval '1 day'),
		(2,'supplier','supplier_registration',now()-interval '1 day'),
		(3,'supplier','supplier_membership',now()),
		(4,'seller','manual',now()),
		(5,'seller','store_ownership',now()),
		(5,'supplier','supplier_registration',now()),
		(6,'supplier','supplier_registration',now());
		INSERT INTO user_capabilities VALUES(5,'seller','store_ownership',now())
			ON CONFLICT(user_id,capability) DO UPDATE SET source_type=excluded.source_type;`)
	c := read(false, "")
	if c.SellerRemaining != 49965 || c.SupplierRemaining != 9730 || c.SellerUnits != 35 || c.SupplierUnits != 135 {
		t.Fatalf("only new partner registrations should count: %+v", c)
	}
	changed := read(true, `{"durationDays":14,"revision":1}`)
	if changed.Revision != 2 || changed.DaysRemaining != 14 || !changed.StartedAt.Equal(start.StartedAt) || !changed.EndsAt.Equal(start.EndsAt.AddDate(0, 0, 4)) {
		t.Fatalf("invalid edit: %+v", changed)
	}
	campaignCall(t, mux, jwt, "super_admin", "PUT", adminCampaignPath, `{"durationDays":10,"revision":1}`, 409)
	next := read(false, "")
	if next.ServerNow.IsZero() || next.ServerNow.Before(changed.ServerNow) {
		t.Fatal("public campaign must use a fresh server clock")
	}
	// The two reads have different timestamps but share every other public field.
	next.ServerNow = changed.ServerNow
	if !reflect.DeepEqual(next.campaignProgress, changed.campaignProgress) {
		t.Fatalf("public state does not match edit: %+v", next)
	}
	exec(`INSERT INTO user_capabilities SELECT i,'seller','store_ownership' FROM generate_series(100,1600)i;
		INSERT INTO user_capabilities SELECT i,'supplier','supplier_registration' FROM generate_series(100,200)i;`)
	if full := read(false, ""); full.SellerRemaining != 0 || full.SupplierRemaining != 0 {
		t.Fatal("counters must stop at zero")
	}
	exec(`UPDATE partner_campaign SET started_at=now()-interval '16 days';
		INSERT INTO user_capabilities SELECT 2000,'seller','store_ownership',started_at FROM partner_campaign;`)
	if ended := read(false, ""); ended.DaysRemaining != 0 || ended.SellerRemaining != 49965 || ended.SupplierRemaining != 10000 {
		t.Fatalf("invalid ended campaign: %+v", ended)
	}
}
