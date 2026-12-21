-- Export any approved copy before a schema rollback. Registration history,
-- the launch clock and the revision remain intact.
ALTER TABLE partner_campaign DROP COLUMN IF EXISTS content;
