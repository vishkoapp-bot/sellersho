package worker

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/drup/platform/internal/jobrunner"
	"github.com/lib/pq"
)

type registrationReporter struct {
	db       *sql.DB
	client   *http.Client
	endpoint string
	chatID   int64
	tehran   *time.Location
}

var telegramTokenPattern = regexp.MustCompile(`^[0-9]+:[A-Za-z0-9_-]+$`)

func (w *BackgroundWorker) SetTelegramRegistrationReports(token, privateChat, proxy string) error {
	token = strings.TrimSpace(token)
	privateChat = strings.TrimSpace(privateChat)
	proxy = strings.TrimSpace(proxy)
	if token == "" && privateChat == "" && proxy == "" {
		return nil
	}
	chatID, err := strconv.ParseInt(privateChat, 10, 64)
	if err != nil || chatID <= 0 || !telegramTokenPattern.MatchString(token) {
		return errors.New("bot token and a positive private chat ID are required")
	}
	tehran, err := time.LoadLocation("Asia/Tehran")
	if err != nil {
		return errors.New("Tehran time zone unavailable")
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	if proxy != "" {
		address, err := url.Parse(proxy)
		if err != nil || address.Scheme != "https" || address.Hostname() == "" || (address.Path != "" && address.Path != "/") || address.RawQuery != "" || address.Fragment != "" {
			return errors.New("invalid Telegram HTTPS proxy URL")
		}
		transport.Proxy = http.ProxyURL(address)
	}
	w.telegram = &registrationReporter{
		db:       w.db,
		endpoint: "https://api.telegram.org/bot" + token + "/sendMessage",
		chatID:   chatID,
		tehran:   tehran,
		client: &http.Client{
			Transport:     transport,
			Timeout:       7 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
	return nil
}

type registrationReportRow struct {
	id           string
	role         string
	registeredAt time.Time
	campaign     bool
}

type registrationReportCounts struct {
	total    int64
	campaign int64
}

// Match the campaign funnel's verified signup attribution. The outbound
// payload contains only the time, role, and a boolean campaign marker.
const reportCampaignMatch = `EXISTS (
    SELECT 1 FROM user_capabilities c
    JOIN partner_campaign_attributions a ON a.user_id=c.user_id AND a.role=q.role AND a.campaign_id=1
    JOIN partner_campaign_events e USING (campaign_id,session_hash,role)
    WHERE c.id=q.capability_id AND e.event='signup_started' AND e.created_at<=q.registered_at
      AND ((q.role='seller' AND a.linked_at<=q.registered_at)
       OR (q.role='supplier' AND EXISTS (
            SELECT 1 FROM partner_campaign_events verified WHERE verified.campaign_id=a.campaign_id
              AND verified.session_hash=a.session_hash AND verified.role=a.role AND verified.event='otp_verified')))
)`

func (r *registrationReporter) pending(ctx context.Context) ([]registrationReportRow, error) {
	// Supplier registration can precede OTP. Allow time for the verified
	// attribution to arrive before composing the first notification.
	rows, err := r.db.QueryContext(ctx, `SELECT q.capability_id, q.role, q.registered_at, `+reportCampaignMatch+`
		FROM telegram_registration_reports q
		WHERE q.reported_at IS NULL AND q.registered_at <= now() - interval '45 seconds'
		ORDER BY q.registered_at, q.capability_id LIMIT 20`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var registrations []registrationReportRow
	for rows.Next() {
		var row registrationReportRow
		if err := rows.Scan(&row.id, &row.role, &row.registeredAt, &row.campaign); err != nil {
			return nil, err
		}
		registrations = append(registrations, row)
	}
	return registrations, rows.Err()
}

func (r *registrationReporter) todaysCounts(ctx context.Context, now time.Time) (map[string]registrationReportCounts, error) {
	local := now.In(r.tehran)
	start := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, r.tehran)
	rows, err := r.db.QueryContext(ctx, `SELECT q.role, count(*), count(*) FILTER (WHERE `+reportCampaignMatch+`)
		FROM telegram_registration_reports q WHERE q.registered_at >= $1 AND q.registered_at < $2 GROUP BY q.role`, start, start.AddDate(0, 0, 1))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	counts := make(map[string]registrationReportCounts, 2)
	for rows.Next() {
		var role string
		var count registrationReportCounts
		if err := rows.Scan(&role, &count.total, &count.campaign); err != nil {
			return nil, err
		}
		counts[role] = count
	}
	return counts, rows.Err()
}

func (r *registrationReporter) sendPending(ctx context.Context) (jobrunner.Result, error) {
	registrations, err := r.pending(ctx)
	if err != nil || len(registrations) == 0 {
		return jobrunner.Result{}, err
	}
	now := time.Now()
	counts, err := r.todaysCounts(ctx, now)
	if err != nil {
		return jobrunner.Result{}, err
	}
	if err := r.send(ctx, r.message(registrations, counts, now)); err != nil {
		return jobrunner.Result{}, err
	}
	ids := make([]string, 0, len(registrations))
	for _, registration := range registrations {
		ids = append(ids, registration.id)
	}
	_, err = r.db.ExecContext(ctx, `UPDATE telegram_registration_reports SET reported_at=now()
		WHERE capability_id=ANY($1::uuid[]) AND reported_at IS NULL`, pq.Array(ids))
	return jobrunner.Result{Affected: int64(len(ids))}, err
}

func (r *registrationReporter) message(registrations []registrationReportRow, counts map[string]registrationReportCounts, now time.Time) string {
	var msg strings.Builder
	fmt.Fprintf(&msg, "ثبت‌نام‌های جدید سلرشو · %d\nجمع امروز به وقت تهران (%s)\n", len(registrations), now.In(r.tehran).Format("2006/01/02"))
	roles := []struct{ key, name string }{{"seller", "دراپ‌شیپر"}, {"supplier", "تأمین‌کننده"}}
	for _, role := range roles {
		count := counts[role.key]
		fmt.Fprintf(&msg, "%s: %d ثبت‌نام، %d از کمپین\n", role.name, count.total, count.campaign)
	}
	for _, role := range roles {
		var entries strings.Builder
		for _, row := range registrations {
			if row.role != role.key {
				continue
			}
			source := "بدون انتساب ثبت‌شده"
			if row.campaign {
				source = "کمپین"
			}
			fmt.Fprintf(&entries, "• %s · %s\n", row.registeredAt.In(r.tehran).Format("2006/01/02 15:04"), source)
		}
		if entries.Len() > 0 {
			fmt.Fprintf(&msg, "\n%s\n%s", role.name, entries.String())
		}
	}
	return strings.TrimSpace(msg.String())
}

func (r *registrationReporter) send(ctx context.Context, text string) error {
	payload, err := json.Marshal(struct {
		ChatID  int64  `json:"chat_id"`
		Text    string `json:"text"`
		Protect bool   `json:"protect_content"`
	}{r.chatID, text, true})
	if err != nil {
		return errors.New("unable to encode Telegram report")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.endpoint, bytes.NewReader(payload))
	if err != nil {
		return errors.New("unable to prepare Telegram report")
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := r.client.Do(req)
	if err != nil {
		// Transport errors can contain the endpoint and its token.
		return errors.New("Telegram report delivery unavailable")
	}
	defer resp.Body.Close()
	var received struct {
		OK bool `json:"ok"`
	}
	if resp.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&received) != nil || !received.OK {
		return errors.New("Telegram did not accept the report")
	}
	return nil
}
