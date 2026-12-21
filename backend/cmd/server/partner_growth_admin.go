package main

import (
	"encoding/json"
	"net/http"
	"strconv"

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
	Event string `json:"event"`
	Count int64  `json:"count"`
}

func (g partnerGrowth) adminFunnel(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, g.db) {
		return
	}
	// A visit to the common entry page belongs to both paths. Multiple
	// paths/placements and revisits are collapsed per session at each stage.
	rows, err := g.db.QueryContext(r.Context(), partnerMilestones+`, events AS (
            SELECT campaign_id,session_hash,role,event FROM partner_campaign_events
            UNION ALL
            SELECT campaign_id,session_hash,role,event FROM milestones
        ) SELECT roles.role, CASE
            WHEN e.event IN ('hero_cta_click','secondary_cta_click','role_selected','campaign_cta_clicked') THEN 'cta_clicked'
            ELSE e.event END AS stage, count(DISTINCT e.session_hash)
        FROM events e JOIN (VALUES ('seller'),('supplier')) roles(role)
            ON e.role=roles.role OR (e.role='general' AND e.event='landing_view')
        WHERE e.campaign_id=1 GROUP BY roles.role,stage`)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	counts := map[string]map[string]int64{"seller": {}, "supplier": {}}
	for rows.Next() {
		var role, event string
		var count int64
		if err := rows.Scan(&role, &event, &count); err != nil {
			writeInternalError(w, err)
			return
		}
		counts[role][event] = count
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	stages := func(role string, names ...string) []partnerStage {
		out := make([]partnerStage, len(names))
		for i, name := range names {
			out[i] = partnerStage{Event: name, Count: counts[role][name]}
		}
		return out
	}
	t01WriteJSON(w, http.StatusOK, map[string][]partnerStage{
		"seller":   stages("seller", "landing_view", "cta_clicked", "signup_started", "otp_verified", "store_created", "first_product_added", "first_order_paid"),
		"supplier": stages("supplier", "landing_view", "signup_started", "otp_verified", "signup_completed", "first_product_submitted", "first_product_approved"),
	})
}
