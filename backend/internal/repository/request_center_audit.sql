-- Run on an authorized isolated copy. Returns aggregate evidence only.
-- Null linkage or a missing notice is a review signal, never permission to
-- invent an approval, pay money, change ownership, or redeliver old notices.
WITH findings(label, n) AS (
 SELECT 'pending_admin_records',count(*) FROM pending_approvals WHERE status='pending'
 UNION ALL SELECT 'pending_over_7_days',count(*) FROM pending_approvals
  WHERE status='pending' AND created_at < now()-interval '7 days'
 UNION ALL SELECT 'unknown_payload_shape',count(*) FROM pending_approvals
  WHERE jsonb_typeof(requested_data) IS DISTINCT FROM 'object'
 UNION ALL SELECT 'store_owner_mismatch',count(*) FROM pending_approvals a
  WHERE a.entity_type IN ('store_name','store_slug','custom_domain') AND a.status='pending'
  AND NOT EXISTS(SELECT FROM stores s WHERE s.id=a.target_id AND s.owner_user_id::text=a.requested_by)
 UNION ALL SELECT 'missing_supplier',count(*) FROM pending_approvals a
  WHERE a.entity_type IN ('proposed_product','warranty_property','product_addon','brand_request','product_amendment')
  AND NOT EXISTS(SELECT FROM suppliers s WHERE s.id=a.requested_by)
 UNION ALL SELECT 'duplicate_open_payload',count(*) FROM (
  SELECT entity_type,target_id,requested_by FROM pending_approvals WHERE status='pending'
  GROUP BY entity_type,target_id,requested_by,requested_data HAVING count(*)>1) d
 UNION ALL SELECT 'approval_without_reviewer_notice',count(*) FROM pending_approvals a
  WHERE a.status='pending' AND NOT EXISTS(SELECT FROM notification_outbox n
   WHERE n.kind IN ('approval_requested','store_change_requested') AND n.payload->>'approval_id'=a.id)
 UNION ALL SELECT 'no_result_notice_evidence',count(*) FROM pending_approvals a
  WHERE a.status<>'pending' AND NOT EXISTS(SELECT FROM notification_outbox n
   WHERE n.kind NOT IN ('approval_requested','store_change_requested')
    AND a.id IN (n.payload->>'approval_id',n.payload->>'proposal_id',n.payload->>'request_id'))
 UNION ALL SELECT 'brand_missing_or_mismatched_approval',count(*) FROM supplier_brand_requests b
  WHERE NOT EXISTS(SELECT FROM pending_approvals a WHERE a.id=b.id AND a.entity_type='brand_request'
   AND a.requested_by=b.supplier_id AND a.status=b.status)
 UNION ALL SELECT 'warranty_missing_or_mismatched_approval',count(*) FROM warranty_property_requests w
  WHERE NOT EXISTS(SELECT FROM pending_approvals a WHERE a.entity_type='warranty_property'
   AND coalesce(nullif(a.requested_data->>'warranty_request_id',''),a.target_id)=w.id AND a.requested_by=w.supplier_id AND a.status=w.status)
 UNION ALL SELECT 'unlinked_pending_addon',count(*) FROM product_addons p
  WHERE p.owner_type='supplier' AND p.approval_status='pending' AND NOT EXISTS(SELECT FROM pending_approvals a
   WHERE a.entity_type='product_addon' AND a.target_id=p.id AND a.requested_by=p.owner_supplier_id AND a.status='pending')
 UNION ALL SELECT 'pending_but_active_addon',count(*) FROM product_addons WHERE approval_status='pending' AND is_active
 UNION ALL SELECT 'broken_early_payout_link',count(*) FROM seller_early_withdrawals w
  WHERE w.status='approved' AND NOT EXISTS(SELECT FROM payout_requests p WHERE p.id=w.payout_request_id AND p.store_id=w.store_id AND p.amount=w.net_amount)
 UNION ALL SELECT 'withdrawals_above_wallet_hold',count(*) FROM (
  SELECT customer_id,sum(amount) amount FROM customer_withdrawal_requests WHERE status IN ('pending','approved') GROUP BY customer_id
 ) h LEFT JOIN customer_wallets w ON w.customer_id=h.customer_id WHERE h.amount>coalesce(w.locked_balance,0)
 UNION ALL SELECT 'ticket_without_message',count(*) FROM support_tickets t WHERE NOT EXISTS(SELECT FROM support_ticket_messages m WHERE m.ticket_id=t.id)
 UNION ALL SELECT 'unroutable_legacy_pending',count(*) FROM pending_approvals
  WHERE status='pending' AND entity_type IN ('payout','product_gallery_update','product_variant_create','product_variant_create_bulk')
)
SELECT label,n FROM findings ORDER BY label;
