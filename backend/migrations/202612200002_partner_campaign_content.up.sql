-- Optional public copy shares the schedule's optimistic revision. Existing
-- campaigns start with no offer, and replays never reset the launch clock.
ALTER TABLE partner_campaign
    ADD COLUMN IF NOT EXISTS content jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(content) = 'object');
