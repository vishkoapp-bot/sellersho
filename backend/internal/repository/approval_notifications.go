package repository

import (
	"context"
	"database/sql"
	"strings"

	"github.com/drup/platform/internal/accesspolicy"
)

// Persist the inbox entry and its notices together. PostgreSQL delivers the
// wakeup only on commit, and carries no request content or credentials.
func approvalNoticeTx(ctx context.Context, tx *sql.Tx, user, kind, title, body string, payload map[string]any) error {
	if err := NotifyUser(ctx, tx, user, kind, truncateRunes(title, 200), body, payload); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, "SELECT pg_notify('approval_notice', $1)", user)
	return err
}

func notifyApprovalReviewersTx(ctx context.Context, tx *sql.Tx, id string) error {
	var entity, target, title string
	err := tx.QueryRowContext(ctx, `SELECT entity_type,target_id,title FROM pending_approvals WHERE id=$1 AND status='pending'`, id).Scan(&entity, &target, &title)
	if err != nil {
		return err
	}
	kind := NotifKindApprovalRequested
	payload := map[string]any{"approval_id": id, "entity_type": entity}
	if entity == "store_name" || entity == "store_slug" || entity == "custom_domain" {
		kind = NotifKindStoreChangeRequested
		payload["store_id"] = target
	}
	restricted := entity == BrandRequestKind || entity == ProductAmendmentKind || entity == "proposed_product"
	return notifyReviewers(ctx, tx, kind, title, payload, restricted)
}

// A source reference opens the owning queue. It never creates a second approval.
func NotifyCenterReviewers(ctx context.Context, tx *sql.Tx, kind, id, title string) error {
	return notifyReviewers(ctx, tx, NotifKindApprovalRequested, title, map[string]any{"center_id": id, "center_kind": kind, "panel": "admin"}, true)
}

func notifyReviewers(ctx context.Context, tx *sql.Tx, kind, title string, payload map[string]any, restricted bool) error {
	rows, err := tx.QueryContext(ctx, `SELECT u.id,u.mobile,c.capability FROM user_capabilities c JOIN users u ON u.id::text=c.user_id::text
  WHERE u.is_active AND c.status='active' AND c.capability IN ('admin','super_admin')
 UNION SELECT id,mobile,'admin' FROM users WHERE is_active AND $1 AND role IN ('admin','finance','finance_specialist','support_specialist')`, kind == NotifKindPayoutRequested)
	if err != nil {
		return err
	}
	defer rows.Close()
	users := map[string]bool{}
	for rows.Next() {
		var user, mobile, capability string
		if err := rows.Scan(&user, &mobile, &capability); err != nil {
			return err
		}
		if restricted && capability != "super_admin" {
			continue
		}
		if capability == "admin" || accesspolicy.IsSuperAdminMobile(mobile) {
			users[user] = true
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for user := range users {
		if err := approvalNoticeTx(ctx, tx, user, kind, title, "برای بررسی این درخواست، اعلان را باز کنید.", payload); err != nil {
			return err
		}
	}
	return nil
}

// Resolve the current owner from the store, never from submitted form data.
func notifyStoreDecisionTx(ctx context.Context, tx *sql.Tx, id, entity, target, requester, title, status, reason string) error {
	var owner string
	err := tx.QueryRowContext(ctx, `SELECT owner_user_id::text FROM stores WHERE id=$1 AND owner_user_id::text=$2`, target, requester).Scan(&owner)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	payload := map[string]any{"approval_id": id, "entity_type": entity, "store_id": target, "status": status}
	kind, subject, body := NotifKindStoreChangeApproved, "تغییر فروشگاه تأیید شد", title
	if entity == "custom_domain" {
		subject = "درخواست دامنه تأیید شد"
		body += " — اتصال نهایی به تأیید DNS بستگی دارد."
	}
	if status == "rejected" {
		kind, subject, body = NotifKindApprovalRejected, "درخواست فروشگاه رد شد", title
		payload["event"] = kind
		payload["reason"] = reason
		if strings.TrimSpace(reason) != "" {
			body += " — دلیل رد: " + reason
		}
	}
	return approvalNoticeTx(ctx, tx, owner, kind, subject, body, payload)
}

// Look up the beneficiary in the source table, never in the submitted JSON.
func NotifyCenterDecision(ctx context.Context, tx *sql.Tx, kind, id, status, reason string) error {
	var owner, panel, subject, account string
	var err error
	switch kind {
	case "trust":
		panel, subject, account = "seller", "بررسی اینماد فروشگاه", id
		err = tx.QueryRowContext(ctx, `SELECT COALESCE(owner_user_id::text,'') FROM stores WHERE id=$1`, id).Scan(&owner)
	case "early":
		panel, subject = "seller", "برداشت زودهنگام"
		err = tx.QueryRowContext(ctx, `SELECT COALESCE(s.owner_user_id::text,''),s.id FROM seller_early_withdrawals w JOIN stores s ON s.id=w.store_id WHERE w.id=$1`, id).Scan(&owner, &account)
	case "withdrawal":
		panel, subject = "customer", "برداشت از کیف پول"
		err = tx.QueryRowContext(ctx, `SELECT customer_id::text FROM customer_withdrawal_requests WHERE id=$1`, id).Scan(&owner)
	case "challenge":
		panel, subject = "supplier", "چالش انحصار"
		err = tx.QueryRowContext(ctx, `SELECT COALESCE(s.owner_user_id::text,''),s.id FROM exclusivity_challenges c JOIN suppliers s ON s.id=c.supplier_id WHERE c.id=$1`, id).Scan(&owner, &account)
	case "product_addon", "warranty_property":
		panel, subject = "supplier", "درخواست کالای مکمل"
		if kind == "warranty_property" {
			subject = "درخواست گارانتی"
		}
		err = tx.QueryRowContext(ctx, `SELECT COALESCE(s.owner_user_id::text,''),s.id FROM pending_approvals a JOIN suppliers s ON s.id=a.requested_by WHERE a.id=$1 AND a.entity_type=$2`, id, kind).Scan(&owner, &account)
	default:
		return ErrApprovalTargetChanged
	}
	if err != nil || owner == "" {
		return err
	}
	body := "درخواست تأیید شد."
	if kind == "withdrawal" || kind == "early" {
		body = "درخواست تأیید شد. انتقال وجه هنوز انجام نشده است."
	}
	if status == "rejected" {
		body = strings.TrimSpace("درخواست رد شد. " + reason)
	}
	payload := map[string]any{"panel": panel, "entity_type": kind, "request_id": id, "status": status}
	if panel == "supplier" {
		payload["supplier_id"] = account
	}
	if panel == "seller" {
		payload["store_id"] = account
	}
	noticeKind := NotifKindRequestReviewed
	if kind == "product_addon" || kind == "warranty_property" {
		payload["approval_id"] = id
		if status == "rejected" {
			noticeKind = NotifKindApprovalRejected
		}
	}
	return approvalNoticeTx(ctx, tx, owner, noticeKind, subject, body, payload)
}
