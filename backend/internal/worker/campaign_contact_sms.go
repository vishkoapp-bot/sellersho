package worker

import (
	"context"
	"database/sql"
	"errors"

	"github.com/drup/platform/internal/dependencybudget"
	"github.com/drup/platform/internal/ippanel"
	"github.com/drup/platform/internal/jobrunner"
	"github.com/google/uuid"
)

type campaignContactSMS struct {
	client  *ippanel.Client
	pattern string
}

func (w *BackgroundWorker) SetCampaignContactSMS(client *ippanel.Client, pattern string) {
	w.contactSMS = &campaignContactSMS{client: client, pattern: pattern}
}

func (w *BackgroundWorker) sendCampaignContactSMS(ctx context.Context) (jobrunner.Result, error) {
	// An accepted send can outlive a provider timeout. Claim before dispatch
	// and do not replay a possibly sent message after a restart or timeout.
	var mobile string
	err := w.db.QueryRowContext(ctx, `UPDATE partner_campaign_contact_sms AS queue
		SET attempted_at=now()
		FROM (
			SELECT pending.lead_id, lead.mobile
			FROM partner_campaign_contact_sms AS pending
			JOIN partner_campaign_leads AS lead ON lead.id=pending.lead_id
			WHERE pending.attempted_at IS NULL
			ORDER BY pending.queued_at,pending.lead_id LIMIT 1
			FOR UPDATE OF pending SKIP LOCKED
		) AS next
		WHERE queue.lead_id=next.lead_id AND queue.attempted_at IS NULL
		RETURNING next.mobile`).Scan(&mobile)
	if errors.Is(err, sql.ErrNoRows) {
		return jobrunner.Result{}, nil
	}
	if err != nil {
		return jobrunner.Result{}, err
	}

	ids, sendErr := w.contactSMS.client.SendNoticePattern(ctx, mobile, w.contactSMS.pattern, map[string]string{"request_type": "تماس"})
	status, providerID, detail := "sent", "", ""
	if sendErr != nil {
		status, detail = "failed", "campaign_contact_sms_send_failed"
		if dependencybudget.IsAmbiguous(sendErr) || ctx.Err() != nil {
			status, detail = "unknown", "campaign_contact_sms_outcome_unknown"
		}
	} else {
		providerID = ids[0]
	}
	_, err = w.db.ExecContext(ctx, `INSERT INTO sms_logs
		(id,mobile_masked,message_type,provider,provider_message_id,status,error)
		VALUES ($1,$2,'campaign_contact','ippanel',$3,$4,$5)`,
		uuid.New(), mobile[:4]+"****"+mobile[len(mobile)-3:], providerID, status, detail)
	return jobrunner.Result{Affected: 1}, err
}
