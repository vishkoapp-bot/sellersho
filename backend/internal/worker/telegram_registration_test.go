package worker

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
)

func TestTelegramRegistrationRequiresPrivateChatAndHTTPSProxy(t *testing.T) {
	for _, cfg := range []struct{ chat, proxy string }{
		{"", ""}, {"-1005678", ""}, {"12345", "http://proxy.example"}, {"12345", "https://proxy.example/?secret=hidden"},
	} {
		worker := NewBackgroundWorker(nil)
		if err := worker.SetTelegramRegistrationReports("1234:fixture", cfg.chat, cfg.proxy); err == nil || worker.telegram != nil || strings.Contains(err.Error(), "hidden") {
			t.Fatal("invalid Telegram setup should remain disabled without exposing configuration")
		}
	}
}

func TestTelegramRegistrationReportsRoleAttributionAndRetries(t *testing.T) {
	db := jobDB(t)
	db.SetMaxOpenConns(1)
	var trigger string
	if err := db.QueryRow(`SELECT pg_get_triggerdef(oid) FROM pg_trigger
		WHERE tgrelid='public.user_capabilities'::regclass AND tgname='telegram_registration_report_trigger'`).Scan(&trigger); err != nil {
		t.Fatal(err)
	}
	jobExec(t, db, `CREATE TEMP TABLE user_capabilities (LIKE public.user_capabilities INCLUDING ALL);
		CREATE TEMP TABLE telegram_registration_reports (LIKE public.telegram_registration_reports INCLUDING ALL);
		CREATE TEMP TABLE partner_campaign_attributions (LIKE public.partner_campaign_attributions INCLUDING ALL);
		CREATE TEMP TABLE partner_campaign_events (LIKE public.partner_campaign_events INCLUDING ALL);`)
	fixtureTrigger := regexp.MustCompile(` ON (public\.)?user_capabilities `).ReplaceAllString(trigger, " ON pg_temp.user_capabilities ")
	if fixtureTrigger == trigger {
		t.Fatal("could not isolate the registration trigger in a temporary table")
	}
	jobExec(t, db, fixtureTrigger)
	jobExec(t, db, `INSERT INTO user_capabilities(user_id,capability,source_type) VALUES
		('11111111-1111-1111-1111-111111111111','seller','store_ownership'),
		('11111111-1111-1111-1111-111111111111','supplier','supplier_registration'),
		('22222222-2222-2222-2222-222222222222','seller','legacy_role'),
		('33333333-3333-3333-3333-333333333333','supplier','supplier_team_invite');
		UPDATE user_capabilities SET source_type='store_ownership' WHERE capability='seller';
		UPDATE telegram_registration_reports SET registered_at=now()-interval '2 minutes';
		INSERT INTO partner_campaign_attributions (user_id, session_hash,role,linked_at) VALUES
		('11111111-1111-1111-1111-111111111111',repeat('a',64),'seller',now()-interval '3 minutes'),
		('11111111-1111-1111-1111-111111111111',repeat('b',64),'supplier',now());
		INSERT INTO partner_campaign_events (session_hash,role,event,page,variant,device,created_at) VALUES
		(repeat('a',64),'seller','signup_started','/','A','mobile',now()-interval '4 minutes'),
		(repeat('b',64),'supplier','signup_started','/','A','mobile',now()-interval '4 minutes');`)

	var requests atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload struct {
			ChatID  int64  `json:"chat_id"`
			Text    string `json:"text"`
			Protect bool   `json:"protect_content"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || r.Method != "POST" || payload.ChatID != 12345 || !payload.Protect {
			t.Errorf("unexpected Telegram request: %v", err)
		}
		for _, required := range []string{"ثبت‌نام‌های جدید سلرشو · 2", "دراپ‌شیپر", "تأمین‌کننده", "· کمپین", "· بدون انتساب ثبت‌شده"} {
			if !strings.Contains(payload.Text, required) {
				t.Errorf("Telegram report omitted %q", required)
			}
		}
		if strings.Contains(payload.Text, "11111111") || strings.Count(payload.Text, "• ") != 2 {
			t.Errorf("Telegram report included an ID or repeated a registration")
		}
		if requests.Add(1) == 1 {
			w.WriteHeader(http.StatusServiceUnavailable)
			fmt.Fprint(w, `{"ok":false}`)
			return
		}
		fmt.Fprint(w, `{"ok":true}`)
	}))
	defer provider.Close()
	worker := NewBackgroundWorker(db)
	if err := worker.SetTelegramRegistrationReports("1234:fixture", "12345", ""); err != nil {
		t.Fatal(err)
	}
	worker.telegram.endpoint = provider.URL
	worker.telegram.client = provider.Client()
	ctx := context.Background()
	if result, err := worker.telegram.sendPending(ctx); err == nil || result.Affected != 0 {
		t.Fatalf("expected the failed delivery to stay queued: %+v, %v", result, err)
	}
	if result, err := worker.telegram.sendPending(ctx); err != nil || result.Affected != 2 {
		t.Fatalf("expected retry to deliver both roles: %+v, %v", result, err)
	}
	if result, err := worker.telegram.sendPending(ctx); err != nil || result.Affected != 0 || requests.Load() != 2 {
		t.Fatalf("successful deliveries must leave the queue: %+v, %v", result, err)
	}
}
