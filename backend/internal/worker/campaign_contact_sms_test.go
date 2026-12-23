package worker

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/drup/platform/internal/ippanel"
)

func TestCampaignContactSMSSendsOnceWithItsOwnPattern(t *testing.T) {
	db := jobDB(t)
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`
		CREATE TEMP TABLE partner_campaign_leads (id uuid PRIMARY KEY, mobile text NOT NULL);
		CREATE TEMP TABLE partner_campaign_contact_sms (LIKE public.partner_campaign_contact_sms INCLUDING ALL);
		CREATE TEMP TABLE sms_logs (LIKE public.sms_logs INCLUDING ALL);
		INSERT INTO partner_campaign_leads VALUES ('11111111-1111-1111-1111-111111111111','09121234567');
		INSERT INTO partner_campaign_contact_sms (lead_id) SELECT id FROM partner_campaign_leads`); err != nil {
		t.Fatal(err)
	}
	var requests atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		var payload struct {
			Code   string
			Params map[string]string
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || r.Method != "POST" || payload.Code != "contact-fixture" || payload.Params["request_type"] != "تماس" {
			t.Errorf("unexpected contact SMS request: %v", err)
		}
		w.Write([]byte(`{"meta":{"status":true},"data":{"message_outbox_ids":[123]}}`))
	}))
	defer provider.Close()
	worker := NewBackgroundWorker(db)
	worker.SetCampaignContactSMS(ippanel.New(provider.URL, "fixture", "fixture"), "contact-fixture")
	for i := 0; i < 2; i++ {
		if _, err := worker.sendCampaignContactSMS(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	var logged int
	if err := db.QueryRow(`SELECT count(*) FROM sms_logs WHERE message_type='campaign_contact' AND status='sent' AND provider_message_id='123'`).Scan(&logged); err != nil || logged != 1 || requests.Load() != 1 {
		t.Fatalf("expected one send and log: sends=%d logs=%d error=%v", requests.Load(), logged, err)
	}
}
