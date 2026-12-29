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
	rows, err := tx.QueryContext(ctx, `SELECT u.id,u.mobile,c.capability FROM user_capabilities c JOIN users u ON u.id::text=c.user_id::text
  WHERE u.is_active AND c.status='active' AND c.capability IN ('admin','super_admin')`)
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
		if (entity == BrandRequestKind || entity == ProductAmendmentKind || entity == "proposed_product") && capability != "super_admin" {
			continue
		}
		if capability == "admin" || accesspolicy.IsSuperAdminMobile(mobile) {
			users[user] = true
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	kind := NotifKindApprovalRequested
	payload := map[string]any{"approval_id": id, "entity_type": entity}
	if entity == "store_name" || entity == "store_slug" || entity == "custom_domain" {
		kind = NotifKindStoreChangeRequested
		payload["store_id"] = target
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
