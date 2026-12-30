package main

// Shared by the cursor, list, unread count and both mark-read operations.
// Bind the authenticated recipient first. Panel is an internal constant.
// A legacy row gets at most one owner. Missing evidence yields SQL NULL.
const notificationPanelSQL = `CASE
 WHEN payload ? 'panel' THEN payload->>'panel'
 WHEN kind IN ('order_status','payment_failed','refund_issued','return_approved','return_rejected',
   'return_cod_refused','supplier_order_accepted','carrier_failed') THEN 'customer'
 WHEN kind IN ('approval_requested','store_change_requested','dispute_filed','payout_requested',
   'supplier_registered','operations_alert') THEN 'admin'
 WHEN kind IN ('inbound_created','inbound_dispatched','supplier_return_in_transit','return_qc') THEN 'warehouse'
 WHEN kind IN ('supplier_approved','supplier_rejected','proposal_approved','proposal_rejected',
   'supplier_return_reviewed','supplier_parcel_charge','return_qc_charged','storage_fee_charged') THEN 'supplier'
 WHEN kind IN ('settlement_skipped','settlement_created','store_change_approved') THEN 'seller'
 WHEN kind='approval_rejected' THEN CASE
   WHEN payload->>'entity_type' IN ('store_name','store_slug','custom_domain') THEN 'seller'
   WHEN payload->>'entity_type' IN ('product_amendment','proposed_product','product_addon','warranty_property') THEN 'supplier' END
 WHEN kind='finance_adjustment' THEN payload->>'target_kind'
 WHEN kind IN ('payout_transfer_confirmed','payout_reviewed') THEN CASE
   WHEN NULLIF(payload->>'supplier_id','') IS NOT NULL THEN 'supplier'
   WHEN NULLIF(payload->>'store_id','') IS NOT NULL THEN 'seller' END
 WHEN kind='order_cancelled' THEN CASE
   WHEN payload->>'event'='order_expired' THEN 'customer'
   WHEN body LIKE '%آماده‌سازی آن را متوقف کنید%' THEN 'supplier'
   WHEN payload->>'event'='order_cancelled' THEN 'seller' END
 WHEN kind='delivery_confirmed' THEN CASE
   WHEN body LIKE '%سود فروشنده پس از پایان مهلت مرجوعی آزاد می‌شود%' THEN 'supplier'
   WHEN body LIKE '%سود شما پس از پایان مهلت مرجوعی آزاد می‌شود%' THEN 'seller'
   WHEN body LIKE '%مرجوعی اقدام کنید%' OR body LIKE 'تحویل سفارش شما%' THEN 'customer' END
 WHEN kind='dispute_resolved' THEN CASE
   WHEN body LIKE '%مسئولیت با تأمین‌کننده اعلام شد%' THEN 'supplier'
   WHEN body LIKE '%مسئولیت با فروشنده اعلام شد%' THEN 'seller'
   WHEN body LIKE 'پرونده اختلاف سفارش %' OR body LIKE 'نتیجه بررسی اختلاف سفارش شما%' THEN 'customer' END
 WHEN kind='ticket_reply' THEN CASE WHEN title LIKE 'پاسخ جدید در تیکت %' THEN 'admin'
   ELSE (SELECT t.requester_role FROM support_tickets t WHERE t.id=notification_outbox.payload->>'ticket_id'
       AND t.requester_user_id=$1::uuid) END
 WHEN kind='return_shipped' THEN (SELECT CASE WHEN NULLIF(r.destination_supplier_warehouse_id,'') IS NOT NULL
       THEN 'supplier' ELSE 'warehouse' END FROM customer_returns r WHERE r.id::text=notification_outbox.payload->>'return_id')
 WHEN kind='return_requested' THEN (SELECT CASE WHEN u.role IN ('warehouse_staff','logistics_specialist') THEN 'warehouse'
       WHEN u.role IN ('admin','super_admin') THEN 'admin' END FROM users u WHERE u.id=$1::uuid)
 WHEN kind IN ('order_placed','payment_confirmed','profit_released','low_stock') THEN CASE
   WHEN kind='profit_released' AND body LIKE '%سود فروشنده آن آزاد شد%' THEN 'supplier'
   WHEN kind='profit_released' AND body LIKE '%به موجودی قابل برداشت شما اضافه شد%' THEN 'seller'
   WHEN EXISTS (SELECT 1 FROM order_items oi JOIN products p ON p.id=oi.product_id JOIN suppliers s ON s.id=p.supplier_id
     WHERE oi.order_id=notification_outbox.payload->>'order_id' AND s.owner_user_id=$1::uuid
     AND (notification_outbox.kind<>'low_stock' OR p.id=notification_outbox.payload->>'product_id'
       OR oi.variant_id::text=notification_outbox.payload->>'variant_id')) THEN 'supplier'
   WHEN EXISTS (SELECT 1 FROM stores s WHERE s.id=notification_outbox.payload->>'store_id' AND s.owner_user_id=$1::uuid) THEN 'seller'
   WHEN EXISTS (SELECT 1 FROM suppliers s WHERE s.id=notification_outbox.payload->>'supplier_id' AND s.owner_user_id=$1::uuid) THEN 'supplier'
 END
END`

func inboxPanelFilter(panel string) (string, []any) {
	return " AND (" + notificationPanelSQL + ")=$2", []any{panel}
}

func sellerNotificationFilter() (string, []any) {
	filter, args := inboxPanelFilter("seller")
	return filter + ` AND CASE
   WHEN kind IN ('approval_rejected','store_change_approved') THEN EXISTS (
      SELECT 1 FROM pending_approvals pa JOIN stores s ON s.id=pa.target_id
      WHERE pa.id=notification_outbox.payload->>'approval_id' AND s.owner_user_id=$1::uuid)
   WHEN kind IN ('payout_reviewed','payout_transfer_confirmed','request_reviewed') THEN EXISTS (
      SELECT 1 FROM stores s WHERE s.id=notification_outbox.payload->>'store_id' AND s.owner_user_id=$1::uuid)
   ELSE TRUE END`, args
}

func supplierNotificationFilter(supplierID string) (string, []any) {
	filter, args := inboxPanelFilter("supplier")
	return filter + ` AND CASE
   WHEN kind='ticket_reply' THEN $3<>'' AND EXISTS (
      SELECT 1 FROM support_tickets t WHERE t.id=notification_outbox.payload->>'ticket_id'
      AND t.requester_role='supplier' AND t.requester_user_id=$1::uuid
      AND (t.requester_account_id=$3 OR (t.requester_account_id='' AND EXISTS (
        SELECT 1 FROM suppliers s WHERE s.id=$3 AND s.owner_user_id=$1::uuid))))
   WHEN kind IN ('payout_reviewed','payout_transfer_confirmed','request_reviewed') OR (kind IN ('approval_rejected','proposal_approved','proposal_rejected') AND payload ? 'supplier_id') THEN payload->>'supplier_id'=$3
   ELSE TRUE END`, append(args, supplierID)
}
