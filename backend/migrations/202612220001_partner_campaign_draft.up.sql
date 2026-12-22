ALTER TABLE partner_campaign
    ADD COLUMN IF NOT EXISTS draft_content jsonb
        CHECK (jsonb_typeof(draft_content) = 'object');
