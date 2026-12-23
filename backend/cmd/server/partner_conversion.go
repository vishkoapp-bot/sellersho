package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"log/slog"
	"time"
)

// Partner metadata is optional and never selects a login capability. A
// successful OTP action can only extend a campaign signup already observed
// for the same random session and role. No phone or code is passed here.
type partnerOTPObserver func(context.Context, json.RawMessage, string, string)

func observePartnerOTP(db *sql.DB) partnerOTPObserver {
	return func(ctx context.Context, metadata json.RawMessage, event, userID string) {
		var partner struct {
			SessionID string `json:"sessionId"`
			Role      string `json:"role"`
		}
		if db == nil || len(metadata) == 0 || len(metadata) > 256 || json.Unmarshal(metadata, &partner) != nil ||
			(partner.Role != "seller" && partner.Role != "supplier") {
			return
		}
		hash := partnerSessionHash(partner.SessionID)
		if hash == "" {
			return
		}
		// Keep analytics failures out of the authentication response.
		ctx, cancel := context.WithTimeout(ctx, 250*time.Millisecond)
		defer cancel()
		_, err := db.ExecContext(ctx, `WITH started AS (
            SELECT * FROM partner_campaign_events
            WHERE campaign_id=1 AND session_hash=$1 AND role=$2 AND event='signup_started'
            ORDER BY created_at LIMIT 1
        ), linked AS (
            INSERT INTO partner_campaign_attributions(session_hash,role,user_id)
            SELECT session_hash,role,NULLIF($4,'')::uuid FROM started
            WHERE $3='otp_verified' AND $4<>''
            ON CONFLICT DO NOTHING
        )
        INSERT INTO partner_campaign_events
            (session_hash,role,event,page,cta_location,variant,device,utm_source,utm_medium,utm_campaign,utm_content)
        SELECT session_hash,role,$3,page,cta_location,variant,device,utm_source,utm_medium,utm_campaign,utm_content
        FROM started ON CONFLICT DO NOTHING`, hash, partner.Role, event, userID)
		if err != nil {
			slog.Warn("partner OTP attribution unavailable")
		}
	}
}

// The first grant and its store/supplier record commit together. A later
// login, extra store or supplier team invitation is not another conversion.
// Attribute the grant to the last verified signup. A new supplier may
// register before OTP, while an existing account can use its verified session.
// All downstream outcomes are read from the authoritative business records.
// Checkout and payment callbacks perform no analytics writes or extra I/O.
const partnerMilestones = `WITH registrations AS (
    SELECT DISTINCT ON (a.campaign_id,a.user_id,a.role)
           e.campaign_id,e.session_hash,e.role,e.page,e.cta_location,e.variant,e.device,
           e.utm_source,e.utm_medium,e.utm_campaign,e.utm_content,
           a.user_id,a.first_product_added_at,a.first_store_buyable_at,a.first_store_link_shared_at,c.source_id,
           GREATEST(a.linked_at,c.created_at) AS completed_at,c.created_at AS registered_at
    FROM partner_campaign_attributions a
    JOIN partner_campaign_events e USING(campaign_id,session_hash,role)
    JOIN user_capabilities c ON c.user_id=a.user_id AND c.capability=a.role
    WHERE a.campaign_id=1 AND e.event='signup_started' AND e.created_at<=c.created_at
      AND ((a.role='seller' AND c.source_type='store_ownership' AND a.linked_at<=c.created_at)
        OR (a.role='supplier' AND c.source_type='supplier_registration' AND (a.linked_at<=c.created_at OR EXISTS (
            SELECT 1 FROM partner_campaign_events verified WHERE verified.campaign_id=a.campaign_id
              AND verified.role=a.role AND verified.session_hash=a.session_hash AND verified.event='otp_verified'))))
    ORDER BY a.campaign_id,a.user_id,a.role,e.created_at DESC,a.session_hash
), sales AS (
    SELECT a.session_hash,min(r.verified_at) AS paid_at
    FROM registrations a
    JOIN stores s ON s.owner_user_id=a.user_id AND s.owner_type='dropshipper'
    JOIN orders o ON o.store_id=s.id AND o.payment_status IN ('paid','refund_pending','refunded')
    JOIN order_payment_receipts r ON r.order_id=o.id AND r.funding_kind='gateway'
    JOIN payment_transactions p ON p.id=r.payment_id AND p.order_id=o.id AND NOT p.compensation_capture
    WHERE a.role='seller' AND r.verified_at>=a.registered_at
    GROUP BY a.session_hash
), products AS (
    SELECT a.session_hash, min(p.created_at) AS submitted_at,
           min(p.reviewed_at) FILTER (WHERE p.status='approved') AS approved_at
    FROM registrations a
    JOIN suppliers s ON s.id=a.source_id AND s.owner_user_id=a.user_id
    JOIN pending_approvals p ON p.requested_by=s.id AND p.entity_type='proposed_product'
    WHERE a.role='supplier' AND p.created_at>=a.registered_at
    GROUP BY a.session_hash
), milestones AS (
    SELECT a.campaign_id,a.session_hash,a.role,m.event,a.page,a.cta_location,a.variant,a.device,
           a.utm_source,a.utm_medium,a.utm_campaign,a.utm_content,m.created_at
    FROM registrations a
    LEFT JOIN sales s ON a.role='seller' AND s.session_hash=a.session_hash
    LEFT JOIN products p ON a.role='supplier' AND p.session_hash=a.session_hash
    CROSS JOIN LATERAL (VALUES
        ('signup_completed',a.completed_at),
        ('store_created',CASE WHEN a.role='seller' THEN a.registered_at END),
        ('first_product_added',CASE WHEN a.role='seller' THEN a.first_product_added_at END),
        ('first_store_buyable',CASE WHEN a.role='seller' THEN a.first_store_buyable_at END),
        ('first_store_link_shared',CASE WHEN a.role='seller' THEN a.first_store_link_shared_at END),
        ('first_order_paid',s.paid_at),
        ('first_product_submitted',p.submitted_at),
        ('first_product_approved',p.approved_at)
    ) m(event,created_at)
    WHERE m.created_at IS NOT NULL
)`
