-- Contacts are purpose-limited. A retry cannot overwrite another person's
-- details, restart follow-up, or establish new advertising consent.
CREATE TABLE partner_campaign_leads (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign_id smallint NOT NULL DEFAULT 1 REFERENCES partner_campaign(id),
    role text NOT NULL CHECK (role IN ('seller','supplier')),
    mobile varchar(11) NOT NULL CHECK (mobile ~ '^09[0-9]{9}$'),
    business_name varchar(100) NOT NULL DEFAULT '',
    page text NOT NULL CHECK (page IN ('/','/join','/become-seller','/become-supplier')),
    utm_source varchar(96) NOT NULL DEFAULT '',
    utm_medium varchar(96) NOT NULL DEFAULT '',
    utm_campaign varchar(96) NOT NULL DEFAULT '',
    utm_content varchar(96) NOT NULL DEFAULT '',
    consented_at timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','closed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (campaign_id, role, mobile),
    CHECK (role <> 'supplier' OR length(btrim(business_name)) >= 2)
);
CREATE INDEX partner_campaign_leads_queue ON partner_campaign_leads(campaign_id, status, created_at DESC, id DESC);
CREATE INDEX partner_campaign_leads_recent ON partner_campaign_leads(campaign_id, created_at DESC, id DESC);

-- Only the hash of a random browser session, coarse context, approved event
-- names and server time. No phone, raw identifier, account, IP or free-form
-- payload. Distinct pages/placements survive, retries at one placement do not.
CREATE TABLE partner_campaign_events (
    campaign_id smallint NOT NULL DEFAULT 1 REFERENCES partner_campaign(id),
    session_hash varchar(64) NOT NULL CHECK (session_hash ~ '^[0-9a-f]{64}$'),
    role text NOT NULL CHECK (role IN ('general','seller','supplier')),
    event text NOT NULL CHECK (event IN (
        'landing_view','hero_cta_click','secondary_cta_click','role_selected',
        'how_it_works_viewed','profit_calculator_used','product_showcase_viewed',
        'product_demo_viewed','product_selected','dashboard_demo_opened',
        'comparison_viewed','campaign_viewed','campaign_cta_clicked','faq_opened',
        'lead_form_started','lead_created','signup_started','otp_requested','otp_verified'
    )),
    page text NOT NULL CHECK (page IN ('/','/join','/become-seller','/become-supplier')),
    cta_location varchar(32) NOT NULL DEFAULT '',
    variant text NOT NULL CHECK (variant IN ('A','B','C','D')),
    device text NOT NULL CHECK (device IN ('','mobile','tablet','desktop')),
    utm_source varchar(96) NOT NULL DEFAULT '',
    utm_medium varchar(96) NOT NULL DEFAULT '',
    utm_campaign varchar(96) NOT NULL DEFAULT '',
    utm_content varchar(96) NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (campaign_id,session_hash,role,event,page,cta_location)
);

-- Private, authenticated linkage for later milestones. Analytics rows never
-- contain account IDs. Deleting an account also deletes the linkage.
CREATE TABLE partner_campaign_attributions (
    campaign_id smallint NOT NULL DEFAULT 1 REFERENCES partner_campaign(id),
    session_hash varchar(64) NOT NULL CHECK (session_hash ~ '^[0-9a-f]{64}$'),
    role text NOT NULL CHECK (role IN ('seller','supplier')),
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    linked_at timestamptz NOT NULL DEFAULT now(),
    first_product_added_at timestamptz,
    PRIMARY KEY (campaign_id,session_hash,role)
);
CREATE INDEX partner_campaign_attributions_owner ON partner_campaign_attributions(user_id,role,campaign_id);
