CREATE TABLE partner_campaign_contact_sms (
    lead_id uuid PRIMARY KEY REFERENCES partner_campaign_leads(id) ON DELETE CASCADE,
    queued_at timestamptz NOT NULL DEFAULT now(),
    attempted_at timestamptz
);

CREATE INDEX partner_campaign_contact_sms_pending
    ON partner_campaign_contact_sms (queued_at, lead_id) WHERE attempted_at IS NULL;
