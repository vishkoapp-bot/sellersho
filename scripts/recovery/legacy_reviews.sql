-- One authorized historical batch. Called via legacy_reviews.py with ON_ERROR_STOP.
-- No persistent DDL. Plan only writes temporary tables and rolls back.
BEGIN;
SET LOCAL statement_timeout='7s';
SET LOCAL lock_timeout='750ms';
SET LOCAL idle_in_transaction_session_timeout='12s';
SET LOCAL timezone='UTC';
SET LOCAL search_path=pg_catalog,pg_temp,public;
SET LOCAL client_min_messages=warning;
SELECT :'mode'='apply' AS applying, :'mode'='undo' AS undoing,
       :'mode'='plan' AS planning \gset
CREATE TEMP TABLE batch AS SELECT 'legacy-reviews-20261230-v1'::text AS tag,
  '2026-12-30 16:45:00+00'::timestamptz AS cutoff, :'digest'::text AS expected;

-- Serialize operators. All lock attempts fail fast; don't block reviews or checkout.
\if :planning
\else
DO $$
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('legacy-reviews-20261230-v1',0))
 THEN RAISE EXCEPTION 'another recovery is running'; END IF;
END $$;
\endif
SELECT EXISTS(SELECT FROM audit_logs,batch WHERE id=tag) AS done,
       EXISTS(SELECT FROM audit_logs,batch WHERE id=tag||'-undo') AS undone \gset
\if :undoing
  \if :undone
    SELECT 'already_undone';
    ROLLBACK;
    \quit
  \endif
\else
  \if :done
    SELECT 'already_recorded';
    ROLLBACK;
    \quit
  \endif
\endif

-- Compare the exact generated records (including read flags), the source addon
-- and all affected approvals. Never undo after a review, edit or notification read.
CREATE TEMP VIEW recovery_evidence AS
 WITH notices AS (
  SELECT n.* FROM notification_outbox n,batch b WHERE n.payload->>'recovery_batch'=b.tag
 ), requests AS (
  SELECT a.* FROM pending_approvals a WHERE a.id IN (SELECT payload->>'approval_id' FROM notices)
 ), addons AS (
  SELECT p.* FROM product_addons p WHERE p.id IN
   (SELECT target_id FROM requests WHERE entity_type='product_addon')
 )
 SELECT encode(sha256(convert_to(jsonb_build_array(
    (SELECT jsonb_agg(to_jsonb(n) ORDER BY id) FROM notices n),
    (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM requests a),
    (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM addons p)
 )::text,'UTF8')),'hex') AS fingerprint;

\if :undoing
DO $$
DECLARE b record; audit jsonb; receipt text; addon text; n int;
BEGIN
 SELECT * INTO STRICT b FROM batch;
 SELECT details::jsonb INTO STRICT audit FROM audit_logs WHERE id=b.tag AND operator='request-recovery' FOR UPDATE NOWAIT;
 IF (audit->>'plan') IS DISTINCT FROM b.expected THEN RAISE EXCEPTION 'undo plan mismatch'; END IF;
 receipt := audit->>'receipt';
 PERFORM 1 FROM pending_approvals WHERE id IN
  (SELECT payload->>'approval_id' FROM notification_outbox WHERE payload->>'recovery_batch'=b.tag) FOR UPDATE NOWAIT;
 SELECT target_id INTO addon FROM pending_approvals
   WHERE id=receipt AND entity_type='product_addon' AND status='pending' FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'recovery has been consumed or changed'; END IF;
 PERFORM 1 FROM product_addons WHERE id=addon FOR UPDATE NOWAIT;
 PERFORM 1 FROM notification_outbox WHERE payload->>'recovery_batch'=b.tag FOR UPDATE NOWAIT;
 IF (SELECT fingerprint FROM recovery_evidence) IS DISTINCT FROM (audit->>'after')
  OR EXISTS (SELECT FROM notification_outbox WHERE payload->>'recovery_batch'=b.tag
             AND (status<>'pending' OR read_at IS NOT NULL OR sent_at IS NOT NULL))
  OR EXISTS (SELECT FROM notification_outbox WHERE payload->>'recovery_batch' IS DISTINCT FROM b.tag
             AND receipt IN (payload->>'approval_id',payload->>'request_id',payload->>'proposal_id',payload->>'center_id'))
  OR EXISTS (SELECT FROM pending_approvals WHERE entity_type='product_addon' AND target_id=addon AND id<>receipt)
  OR EXISTS (SELECT FROM product_addon_attachments WHERE addon_id=addon)
  OR EXISTS (SELECT FROM store_product_addons WHERE addon_id=addon)
  OR EXISTS (SELECT FROM proposal_review_history WHERE proposal_id=receipt)
  OR EXISTS (SELECT FROM proposal_field_reviews WHERE proposal_id=receipt)
  OR EXISTS (SELECT FROM product_draft_sku_reservations WHERE proposal_id=receipt)
 THEN RAISE EXCEPTION 'recovery has been consumed or changed'; END IF;
 DELETE FROM notification_outbox WHERE payload->>'recovery_batch'=b.tag;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>34 THEN RAISE EXCEPTION 'incomplete undo'; END IF;
 DELETE FROM pending_approvals WHERE id=receipt AND entity_type='product_addon' AND status='pending';
 IF NOT FOUND THEN RAISE EXCEPTION 'missing receipt'; END IF;
 UPDATE product_addons SET is_active=true WHERE id=addon AND approval_status='pending' AND NOT is_active;
 IF NOT FOUND THEN RAISE EXCEPTION 'addon changed'; END IF;
 INSERT INTO audit_logs(id,operator,action,category,details)
  VALUES(b.tag||'-undo','request-recovery','undo-legacy-reviews','catalog',jsonb_build_object('plan',b.expected)::text);
END $$;
COMMIT;
SELECT 'undone';
\quit
\endif

-- Only the two active, backend-allowlisted super admins. No generic admin,
-- finance, applicant, mobile or mail destination.
CREATE TEMP VIEW eligible AS
 SELECT u.id FROM users u JOIN user_capabilities c ON c.user_id::text=u.id::text
 WHERE u.is_active AND c.status='active' AND c.capability='super_admin'
 AND u.mobile ~ '^09[0-9]{9}$'
 AND encode(sha256(convert_to(u.mobile,'UTF8')),'hex') IN (:'permitted1',:'permitted2');
\if :applying
DO $$
DECLARE owner_id text;
BEGIN
 FOR owner_id IN SELECT DISTINCT owner_supplier_id FROM product_addons,batch
  WHERE owner_type='supplier' AND approval_status='pending' AND created_at<cutoff
 LOOP
  IF NOT pg_try_advisory_xact_lock(hashtextextended('pending:addon:'||owner_id,0))
  THEN RAISE EXCEPTION 'supplier is submitting'; END IF;
 END LOOP;
 PERFORM 1 FROM product_addons,batch WHERE owner_type='supplier' AND approval_status='pending'
     AND created_at<cutoff FOR UPDATE OF product_addons NOWAIT;
 PERFORM 1 FROM pending_approvals,batch WHERE status='pending' AND entity_type='proposed_product'
     AND created_at<cutoff FOR UPDATE OF pending_approvals NOWAIT;
 PERFORM 1 FROM eligible FOR SHARE NOWAIT;
 PERFORM 1 FROM suppliers s JOIN users u ON u.id=s.owner_user_id
   WHERE s.id IN (SELECT requested_by FROM pending_approvals WHERE status='pending' AND entity_type='proposed_product'
         UNION SELECT owner_supplier_id FROM product_addons WHERE approval_status='pending')
   FOR SHARE OF s,u NOWAIT;
END $$;
\endif
CREATE TEMP TABLE reviewers AS SELECT DISTINCT id FROM eligible;
CREATE TEMP TABLE addon AS
 SELECT p.id target, p.owner_supplier_id owner_id, p.title, p.created_at, to_jsonb(p) original,
  ('prop-addon-'||substr(encode(sha256(convert_to(b.tag||':'||p.id,'UTF8')),'hex'),1,32)::uuid)::text receipt,
  jsonb_build_object('title',p.title,'description',coalesce(p.description,''),'kind',p.kind,
   'priceMode',p.price_mode,'priceValue',p.price_value,'capToman',p.cap_toman,
   'sortOrder',p.sort_order,'linkedProductId',p.linked_product_id) submitted
 FROM batch b, product_addons p JOIN suppliers s ON s.id=p.owner_supplier_id
 JOIN users u ON u.id=s.owner_user_id AND u.is_active
 WHERE p.owner_type='supplier' AND s.approval_status='approved' AND s.created_at<=p.created_at
 AND p.created_at<b.cutoff AND p.updated_at<b.cutoff AND p.approval_status='pending' AND p.is_active
 AND p.rejection_reason IS NULL AND length(btrim(p.title))>0
 AND p.kind='physical' AND p.price_mode='fixed' AND p.linked_product_id IS NULL
 AND p.price_value=trunc(p.price_value) AND p.price_value BETWEEN 0 AND 9007199254740991
 AND p.cap_toman BETWEEN 0 AND 9007199254740991
 AND NOT EXISTS (SELECT FROM pending_approvals a WHERE a.entity_type='product_addon'
   AND (a.target_id=p.id OR (a.requested_by=p.owner_supplier_id AND (a.title=p.title OR a.requested_data->>'title'=p.title))))
 AND NOT EXISTS (SELECT FROM product_addons x WHERE x.id<>p.id AND x.owner_supplier_id=p.owner_supplier_id AND x.title=p.title)
 AND NOT EXISTS (SELECT FROM product_addon_attachments WHERE addon_id=p.id)
 AND NOT EXISTS (SELECT FROM store_product_addons WHERE addon_id=p.id);

CREATE TEMP TABLE targets AS
 SELECT a.id, a.entity_type, a.title, to_jsonb(a) original, s.id IS NULL unresolved,
   EXISTS(SELECT FROM products p WHERE p.title=a.title AND p.supplier_id=a.requested_by) AS same_name
 FROM batch b, pending_approvals a LEFT JOIN suppliers s ON s.id=a.requested_by
 LEFT JOIN users u ON u.id=s.owner_user_id
 WHERE a.status='pending' AND a.entity_type='proposed_product' AND a.created_at<b.cutoff
 AND a.reviewed_at IS NULL AND a.requested_data->>'supplierId'=a.requested_by
 AND a.requested_data->>'supplier_id'=a.requested_by
 AND (s.id IS NULL OR (s.approval_status='approved' AND u.is_active AND s.created_at<=a.created_at))
 AND NOT EXISTS(SELECT FROM products p WHERE p.id=a.requested_data->>'product_id')
 AND NOT EXISTS(SELECT FROM proposal_review_history h WHERE h.proposal_id=a.id AND h.action='approved')
 UNION ALL SELECT receipt,'product_addon',title,original,false,false FROM addon;

CREATE TEMP TABLE missing AS
 SELECT t.*,r.id recipient FROM targets t CROSS JOIN reviewers r
 WHERE NOT EXISTS (SELECT FROM notification_outbox n WHERE n.recipient_user_id=r.id
  AND (t.id IN (n.payload->>'approval_id',n.payload->>'proposal_id',n.payload->>'request_id',n.payload->>'center_id')
       OR position(to_jsonb(t.id)::text IN n.payload::text)>0 OR position(t.id IN n.body)>0
       OR (n.kind='approval_requested' AND n.title=t.title AND NOT n.payload ? 'approval_id')));
ALTER TABLE missing ADD PRIMARY KEY(id,recipient);
CREATE TEMP TABLE plan AS SELECT
 (SELECT count(*) FROM addon) new_requests,
 (SELECT count(*) FROM reviewers) recipients,
 count(DISTINCT id) FILTER (WHERE entity_type='proposed_product') open_proposals,
 count(DISTINCT id) FILTER (WHERE unresolved) missing_owner,
 count(DISTINCT id) FILTER (WHERE same_name) similar_title,
 count(*) notifications,
 encode(sha256(convert_to(jsonb_agg(to_jsonb(m) ORDER BY id,recipient)::text,'UTF8')),'hex') fingerprint
 FROM missing m;
SELECT 'plan',* FROM plan;
\if :planning
 ROLLBACK;
 \quit
\endif

DO $$
DECLARE b record; f record; a record; n integer; evidence text;
BEGIN
 SELECT * INTO STRICT b FROM batch;
 SELECT * INTO STRICT f FROM plan;
 IF f.new_requests<>1 OR f.recipients<>2 OR f.open_proposals<>16 OR f.notifications<>34
    OR f.missing_owner<>1 OR f.similar_title<>3 OR f.fingerprint IS DISTINCT FROM b.expected
    OR EXISTS(SELECT FROM notification_outbox WHERE payload->>'recovery_batch'=b.tag)
 THEN RAISE EXCEPTION 'unexpected scope or changed plan'; END IF;
 SELECT * INTO STRICT a FROM addon;
 UPDATE product_addons SET is_active=false WHERE id=a.target AND owner_supplier_id=a.owner_id
   AND is_active AND approval_status='pending' AND to_jsonb(product_addons)=a.original;
 IF NOT FOUND THEN RAISE EXCEPTION 'addon state changed'; END IF;
 INSERT INTO pending_approvals(id,entity_type,target_id,title,requested_data,requested_by,status,created_at)
 VALUES(a.receipt,'product_addon',a.target,a.title,a.submitted,a.owner_id,'pending',a.created_at);

 INSERT INTO notification_outbox(recipient_user_id,kind,title,body,payload)
 SELECT m.recipient,'approval_requested',
  left(CASE WHEN m.unresolved THEN 'هشدار مالکیت · ' WHEN m.same_name THEN 'کالای هم‌نام · '
    ELSE 'بازبینی درخواست قبلی · ' END || m.title,200),
  CASE WHEN m.unresolved THEN 'تأمین‌کننده یافت نشد. تا تعیین مالکیت، این پیشنهاد را تأیید نکنید.'
       WHEN m.same_name THEN 'همین تأمین‌کننده کالایی با این نام دارد. پیش از تأیید، دو کالا را مقایسه کنید.'
       ELSE 'این درخواست از قبل در انتظار بررسی است. برای مشاهده، اعلان را باز کنید.' END,
  jsonb_build_object('panel','admin','approval_id',m.id,'entity_type',m.entity_type,'recovery_batch',b.tag)
 FROM missing m JOIN pending_approvals p ON p.id=m.id AND p.status='pending' AND p.entity_type=m.entity_type
 WHERE NOT EXISTS(SELECT FROM notification_outbox o WHERE o.recipient_user_id=m.recipient
   AND m.id IN (o.payload->>'approval_id',o.payload->>'center_id',o.payload->>'request_id',o.payload->>'proposal_id'));
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>f.notifications OR EXISTS (
  SELECT FROM missing m JOIN notification_outbox o ON o.recipient_user_id=m.recipient
    AND o.payload->>'approval_id'=m.id AND o.kind='approval_requested'
    GROUP BY m.id,m.recipient HAVING count(*)<>1
 ) THEN RAISE EXCEPTION 'notice mismatch'; END IF;
 SELECT fingerprint INTO STRICT evidence FROM recovery_evidence;
 INSERT INTO audit_logs(id,operator,action,category,details)
 VALUES(b.tag,'request-recovery','restore-legacy-reviews','catalog',
  jsonb_build_object('plan',f.fingerprint,'receipt',a.receipt,'after',evidence,
     'new_requests',1,'admin_notices',n,'closed_changes',0)::text);
 PERFORM pg_notify('approval_notice',id::text) FROM reviewers;
END $$;
COMMIT;
SELECT 'applied';
