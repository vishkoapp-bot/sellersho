package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
)

func leadStatus(status string) bool {
	return status == "new" || status == "contacted" || status == "closed"
}

func (g partnerGrowth) adminLeads(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !t01MethodOnly(w, r, http.MethodGet, http.MethodPatch) || t01DBNil(w, g.db) {
		return
	}
	if r.Method == http.MethodPatch {
		var change struct {
			ID     string `json:"id"`
			Status string `json:"status"`
		}
		if !readPartnerBody(w, r, &change) || uuid.Validate(change.ID) != nil || !leadStatus(change.Status) {
			partnerBadRequest(w)
			return
		}
		result, err := g.db.ExecContext(r.Context(), `UPDATE partner_campaign_leads
            SET status=$2,updated_at=CASE WHEN status=$2 THEN updated_at ELSE now() END
            WHERE campaign_id=1 AND id=$1`, change.ID, change.Status)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		n, err := result.RowsAffected()
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if n == 0 {
			t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "درخواست پیدا نشد."})
			return
		}
		partnerSuccess(w)
		return
	}
	query := r.URL.Query()
	status := query.Get("status")
	limit, offset := 25, 0
	var err error
	if query.Has("limit") {
		limit, err = strconv.Atoi(query.Get("limit"))
	}
	if err == nil && query.Has("offset") {
		offset, err = strconv.Atoi(query.Get("offset"))
	}
	if err != nil || limit < 1 || limit > 100 || offset < 0 || (status != "" && !leadStatus(status)) {
		partnerBadRequest(w)
		return
	}
	// One snapshot even if another administrator changes the queue while
	// paging. Expose only the contact and follow-up fields needed here.
	var page json.RawMessage
	err = g.db.QueryRowContext(r.Context(), `WITH matching AS NOT MATERIALIZED (
        SELECT * FROM partner_campaign_leads WHERE campaign_id=1 AND ($1='' OR status=$1)
    ), page AS (
        SELECT id,role,mobile,business_name AS "businessName",page,status,
            utm_source AS "utmSource",utm_medium AS "utmMedium",utm_campaign AS "utmCampaign",utm_content AS "utmContent",
            consented_at AS "consentedAt",created_at AS "createdAt",updated_at AS "updatedAt"
        FROM matching ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3
    ) SELECT json_build_object('total',(SELECT count(*) FROM matching),'leads',COALESCE(json_agg(p),'[]'::json)) FROM page p`,
		status, limit, offset).Scan(&page)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, page)
}

type partnerStage struct {
	Event      string `json:"event"`
	Count      int64  `json:"count"`
	Previous   int64  `json:"previous"`
	Progressed int64  `json:"progressed"`
}

func (g partnerGrowth) adminFunnel(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, g.db) {
		return
	}
	query := r.URL.Query()
	from, through := query.Get("from"), query.Get("through")
	_, fromErr := time.Parse(time.DateOnly, from)
	_, throughErr := time.Parse(time.DateOnly, through)
	source, campaign := query.Get("source"), query.Get("campaign")
	device := query.Get("device")
	role := query.Get("role")
	if (from != "" && fromErr != nil) || (through != "" && throughErr != nil) ||
		(from != "" && through != "" && through < from) ||
		(source != "" && source != safePartnerTag(source)) || (campaign != "" && campaign != safePartnerTag(campaign)) ||
		(device != "" && device != "mobile" && device != "tablet" && device != "desktop") ||
		(role != "" && role != "seller" && role != "supplier" && role != "general") {
		partnerBadRequest(w)
		return
	}
	// Independent stage totals include direct entries and existing users.
	// A transition additionally requires a visit to its previous stage in
	// the same anonymous session, in chronological order.
	rows, err := g.db.QueryContext(r.Context(), partnerMilestones+`, events AS (
            SELECT campaign_id,session_hash,role,event,created_at,utm_source,utm_campaign,device,page FROM partner_campaign_events
            UNION ALL
            SELECT campaign_id,session_hash,role,event,created_at,utm_source,utm_campaign,device,page FROM milestones
        ), scoped AS (
            SELECT campaign_id,session_hash,
                CASE WHEN event='role_selected' AND page IN ('/','/join') THEN 'general' ELSE role END role,
                event,created_at,utm_source,utm_campaign,device
            FROM events
        ), matching AS (
            SELECT session_hash,role,CASE
                WHEN event IN ('hero_cta_click','secondary_cta_click','campaign_cta_clicked') THEN 'cta_clicked'
                ELSE event END AS stage,created_at
            FROM scoped
            WHERE campaign_id=1 AND ($1='' OR created_at >= (NULLIF($1,'')::date::timestamp AT TIME ZONE 'Asia/Tehran'))
              AND ($2='' OR created_at < ((NULLIF($2,'')::date+1)::timestamp AT TIME ZONE 'Asia/Tehran'))
              AND ($3='' OR utm_source=$3) AND ($4='' OR utm_campaign=$4)
              AND ($5='' OR device=$5) AND ($6='' OR role=$6)
        ), seen AS (
            SELECT role,stage,session_hash,min(created_at) AS first_seen,max(created_at) AS last_seen
            FROM matching GROUP BY role,stage,session_hash
        ), counts AS (
            SELECT role,stage,count(*) AS total FROM seen GROUP BY role,stage
        ), sequence(role,step,stage,previous) AS (
            VALUES
                ('general',1,'landing_view',NULL),('general',2,'role_selected',NULL),
                ('seller',1,'landing_view',NULL),('seller',2,'cta_clicked','landing_view'),
                ('seller',3,'signup_started','cta_clicked'),('seller',4,'otp_requested','signup_started'),
                ('seller',5,'otp_verified','otp_requested'),('seller',6,'store_created','otp_verified'),
                ('seller',7,'first_product_added','store_created'),('seller',8,'first_store_buyable','first_product_added'),
                ('seller',9,'first_store_link_shared','first_store_buyable'),('seller',10,'first_order_paid','first_store_buyable'),
                ('seller',11,'lead_form_started',NULL),('seller',12,'lead_created','lead_form_started'),
                ('supplier',1,'landing_view',NULL),('supplier',2,'cta_clicked','landing_view'),
                ('supplier',3,'signup_started','cta_clicked'),('supplier',4,'otp_requested','signup_started'),
                ('supplier',5,'otp_verified','otp_requested'),('supplier',6,'signup_completed','otp_verified'),
                ('supplier',7,'first_product_submitted','signup_completed'),('supplier',8,'first_product_approved','first_product_submitted'),
                ('supplier',9,'lead_form_started',NULL),('supplier',10,'lead_created','lead_form_started')
        )
        SELECT sequence.role,sequence.stage,COALESCE(current.total,0),COALESCE(prior.total,0),(
            SELECT count(*) FROM seen origin
            JOIN seen destination USING(role,session_hash)
            WHERE origin.role=sequence.role AND origin.stage=sequence.previous
              AND destination.stage=sequence.stage AND origin.first_seen <= destination.last_seen
        )
        FROM sequence
        LEFT JOIN counts current ON current.role=sequence.role AND current.stage=sequence.stage
        LEFT JOIN counts prior ON prior.role=sequence.role AND prior.stage=sequence.previous
        ORDER BY sequence.role,sequence.step`, from, through, source, campaign, device, role)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	counts := map[string][]partnerStage{}
	for rows.Next() {
		var segment string
		var stage partnerStage
		if err := rows.Scan(&segment, &stage.Event, &stage.Count, &stage.Previous, &stage.Progressed); err != nil {
			writeInternalError(w, err)
			return
		}
		counts[segment] = append(counts[segment], stage)
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, counts)
}
