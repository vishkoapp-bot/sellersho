-- Disposable/rehearsal rollback only. An application rollback can retain the
-- additive tables, preserving consent history and follow-up state.
DROP TABLE IF EXISTS partner_campaign_attributions;
DROP TABLE IF EXISTS partner_campaign_events;
DROP TABLE IF EXISTS partner_campaign_leads;
