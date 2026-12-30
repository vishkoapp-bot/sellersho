package repository

import (
	"context"
	"encoding/json"
	"time"
)

// RequestFilter only affects the read model. Decisions must go to the owning
// workflow, where locks, authorization, audit records and side effects live.
type RequestFilter struct {
	Kind, Role, State, Search string
	From, Until               *time.Time
	Offset                    int
}

func (r *AdminRepository) RequestCenter(ctx context.Context, f RequestFilter) (json.RawMessage, error) {
	var out json.RawMessage
	err := r.db.QueryRowContext(ctx, requestCenterSQL, f.Kind, f.Role, f.State, f.Search, f.From, f.Until, f.Offset).Scan(&out)
	return out, err
}

// Each row represents a source request, not an event or a joined line item.
// Keep bank details, document keys, contact data and raw payloads out of this
// projection. Count and page share one database snapshot, even on an empty page.
const requestCenterSQL = `
WITH source(kind,id,target,title,owner,role,name,status,created,reviewed,reason,reviewer,detail) AS (
 SELECT a.entity_type::text,a.id::text,a.target_id::text,a.title::text,a.requested_by::text,
  CASE WHEN a.entity_type IN ('store_slug','store_name','custom_domain') THEN 'dropshipper'
       WHEN a.entity_type='payout' THEN 'unknown' ELSE 'supplier' END,
  COALESCE(s.name,p.name,u.full_name)::text,a.status::text,a.created_at,a.reviewed_at,a.rejection_reason::text,NULL::text,
  CASE WHEN a.entity_type IN ('store_name','store_slug','custom_domain') THEN jsonb_build_object(
   'previous',a.requested_data->>'previousValue','proposed',a.requested_data->>'value') END
 FROM pending_approvals a
 LEFT JOIN stores s ON a.entity_type IN ('store_name','store_slug','custom_domain') AND s.id=a.target_id
 LEFT JOIN suppliers p ON p.id=a.requested_by
 LEFT JOIN users u ON u.id::text=a.requested_by
 UNION ALL
 SELECT 'challenge',c.id,c.holder_product_id,c.product_title,c.supplier_id,'supplier',s.name,c.status,c.created_at,c.reviewed_at,c.rejection_reason,c.reviewed_by,
 jsonb_build_object('brand',c.product_brand,'category',c.product_category,'holder',c.holder_title,'variant',c.variant_name,'price',c.proposed_price,'branch',c.branch)
 FROM exclusivity_challenges c LEFT JOIN suppliers s ON s.id=c.supplier_id
 UNION ALL
 SELECT 'early',e.id,e.store_id,s.name,e.store_id,'dropshipper',s.owner_name,e.status,e.created_at,e.processed_at,e.rejection_reason,NULL,
 jsonb_build_object('amount',e.gross_amount,'fee',e.fee_amount,'net',e.net_amount,'payout',e.payout_request_id)
 FROM seller_early_withdrawals e LEFT JOIN stores s ON s.id=e.store_id
 UNION ALL
 SELECT 'withdrawal',id,customer_id::text,customer_name,customer_id::text,'customer',customer_name,status,created_at,reviewed_at,rejection_reason,reviewed_by,jsonb_build_object('amount',amount)
 FROM customer_withdrawal_requests
 UNION ALL
 SELECT 'settlement',id,COALESCE(supplier_id,store_id),recipient_name,COALESCE(supplier_id,store_id),
 CASE WHEN supplier_id IS NOT NULL THEN 'supplier' ELSE 'dropshipper' END,recipient_name,status,created_at,processed_at,rejection_reason,NULL,jsonb_build_object('amount',amount)
 FROM payout_requests
 UNION ALL
 SELECT 'shipping',concat(m.owner_user_id,':',m.method),m.method,m.method,m.owner_user_id::text,'supplier',u.full_name,m.status,COALESCE(m.requested_at,m.created_at),m.decided_at,NULL,m.decided_by::text,
 jsonb_build_object('supplierId',(SELECT min(s.id) FROM suppliers s WHERE s.owner_user_id::text=m.owner_user_id::text HAVING count(*)=1))
 FROM supplier_shipping_methods m LEFT JOIN users u ON u.id::text=m.owner_user_id::text WHERE m.requested_at IS NOT NULL OR m.status='requested'
 UNION ALL
 SELECT 'trust',t.store_id,t.store_id,s.name,s.owner_user_id::text,'dropshipper',s.owner_name,t.enamad_status,t.updated_at,NULL,NULL,t.reviewed_by::text,jsonb_build_object('slug',s.slug)
 FROM store_trust t LEFT JOIN stores s ON s.id=t.store_id WHERE t.enamad_status<>'none'
 UNION ALL
 SELECT 'price',i.id,i.product_id,i.product_id,i.supplier_id,'supplier',s.name,i.status,i.created_at,i.reviewed_at,NULL,NULL,
 jsonb_build_object('previous',i.old_reference,'proposed',i.new_reference,'variant',i.variant_id)
 FROM supplier_price_increases i LEFT JOIN suppliers s ON s.id=i.supplier_id
 UNION ALL
 SELECT 'ticket',t.id,t.reference_id,t.subject,t.requester_user_id::text,CASE WHEN t.requester_role='seller' THEN 'dropshipper' ELSE t.requester_role END,u.full_name,t.status,t.created_at,
 CASE WHEN t.status IN ('closed','resolved') THEN t.updated_at END,NULL,NULL,jsonb_build_object('category',t.category)
 FROM support_tickets t LEFT JOIN users u ON u.id::text=t.requester_user_id::text
 UNION ALL
 SELECT 'dispute',id,order_id,product_title,NULL,'unknown',NULL,status,created_at,resolution_date,resolution_action,NULL,jsonb_build_object('amount',claim_amount)
 FROM disputes
 UNION ALL
 SELECT 'return',id::text,order_id,return_code,customer_id::text,'customer',NULL,status,created_at,NULL,admin_note,NULL,NULL FROM customer_returns
 UNION ALL
 SELECT 'back',r.id,r.product_id,r.product_id,r.supplier_id,'supplier',s.name,r.status,r.created_at,r.reviewed_at,r.review_reason,r.reviewed_by::text,jsonb_build_object('quantity',r.quantity)
 FROM supplier_return_back_requests r LEFT JOIN suppliers s ON s.id=r.supplier_id
 UNION ALL
 SELECT 'recall',r.id,r.product_id,r.product_id,r.supplier_id,'supplier',s.name,r.status,r.created_at,r.reviewed_at,r.rejection_reason,r.reviewed_by::text,jsonb_build_object('quantity',r.requested_quantity)
 FROM supplier_return_requests r LEFT JOIN suppliers s ON s.id=r.supplier_id
 UNION ALL
 SELECT 'inbound',id,warehouse_name,warehouse_name,supplier_id,'supplier',supplier_name,status,created_at,completed_at,NULL,NULL,jsonb_build_object('quantity',items_count)
 FROM inbound_shipments
 UNION ALL
 SELECT 'qc',q.id,q.inbound_id,q.product_id,q.supplier_id,'supplier',s.name,q.status,q.created_at,q.resolved_at,q.admin_resolution,q.reviewed_by::text,NULL
 FROM qc_discrepancies q LEFT JOIN suppliers s ON s.id=q.supplier_id
 UNION ALL
 SELECT 'review',id,product_id,title,customer_id::text,'customer',customer_display_name,status,created_at,moderated_at,moderation_reason,moderated_by::text,NULL
 FROM product_reviews WHERE status<>'deleted'
 UNION ALL
 SELECT 'report',concat(review_id,':',reporter_id),review_id,reason,reporter_id::text,'customer',NULL,
 CASE WHEN resolved_at IS NULL THEN 'pending' ELSE 'resolved' END,created_at,resolved_at,resolution,resolved_by::text,NULL FROM product_review_reports
 UNION ALL
 SELECT 'partner',id::text,campaign_id::text,business_name,id::text,'public',business_name,status,created_at,NULL,NULL,NULL,NULL FROM partner_campaign_leads
 UNION ALL
 SELECT 'store',id,id,name,owner_user_id::text,'dropshipper',owner_name,status,created_at,NULL,rejection_reason,NULL,NULL FROM stores WHERE owner_type='dropshipper' AND status IN ('pending','rejected')
 UNION ALL
 SELECT 'supplier',id,id,name,owner_user_id::text,'supplier',name,approval_status,created_at,approved_at,rejection_reason,approved_by::text,NULL FROM suppliers WHERE approval_status IN ('pending_approval','rejected')
 UNION ALL
 SELECT 'payment',id,id,order_number,NULL,'system',NULL,payment_status,created_at,NULL,NULL,NULL,jsonb_build_object('amount',payable_amount)
 FROM orders WHERE ` + pendingManualConfirmScope + `
), queue AS (
 SELECT *, status IN ('pending','pending_approval','requested','open','assigned','awaiting_return_test','new') AS waiting FROM source
), filtered AS (
 SELECT * FROM queue WHERE ($1='' OR kind=$1) AND ($2='' OR role=$2)
 AND ($3='all' OR ($3='waiting' AND waiting) OR ($3='other' AND NOT waiting) OR status=$3)
 AND ($4='' OR strpos(translate(lower(concat_ws(' ',id,target,title,owner,name)),'۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩','01234567890123456789'),lower($4))>0)
 AND ($5::timestamptz IS NULL OR created >= $5) AND ($6::timestamptz IS NULL OR created < $6)
), page AS (
 SELECT * FROM filtered ORDER BY created DESC NULLS LAST,kind,id LIMIT 25 OFFSET $7
)
SELECT jsonb_build_object('pending',(SELECT count(*) FROM queue WHERE waiting),
 'total',(SELECT count(*) FROM filtered),
 'kinds',(SELECT jsonb_agg(DISTINCT kind ORDER BY kind) FROM queue),
 'roles',(SELECT jsonb_agg(DISTINCT role ORDER BY role) FROM queue),
 'statuses',(SELECT jsonb_agg(DISTINCT status ORDER BY status) FROM queue),
 'items',COALESCE((SELECT jsonb_agg(to_jsonb(page) || jsonb_build_object('history',
 CASE WHEN page.kind IN ('proposed_product','product_amendment') THEN
 (SELECT jsonb_agg(jsonb_build_object('action',h.action,'at',h.created_at,'role',h.actor_role,'field',h.field_key,'reason',h.reason) ORDER BY h.created_at DESC,h.id DESC)
 FROM proposal_review_history h WHERE h.proposal_id=page.id) END) ORDER BY created DESC NULLS LAST,kind,id) FROM page),'[]'::jsonb))`
