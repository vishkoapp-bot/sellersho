// The Python runner overlays this test into cmd/server only for its isolated fixture.
package main

import (
	"os"
	"testing"
)

func TestLegacyAddonDecision(t *testing.T) {
	db := adminDecisionsDB(t)
	var id string
	if err := db.QueryRow("SELECT id FROM pending_approvals WHERE entity_type='product_addon' AND status='pending'").Scan(&id); err != nil {
		t.Fatal(err)
	}
	status := os.Getenv("RECOVERY_DECISION")
	payload := `{"status":"` + status + `","rejectionReason":"اصلاح شود"}`
	if w := reviewAdminDecision(db, id, payload); w.Code != 200 {
		t.Fatalf("decision returned %d", w.Code)
	}
	if w := reviewAdminDecision(db, id, payload); w.Code != 409 {
		t.Fatalf("second decision returned %d", w.Code)
	}
	var count int
	err := db.QueryRow(`SELECT count(*) FROM pending_approvals a JOIN product_addons p ON p.id=a.target_id
	 JOIN suppliers s ON s.id=p.owner_supplier_id
	 JOIN notification_outbox n ON n.recipient_user_id=s.owner_user_id AND n.payload->>'approval_id'=a.id
	 WHERE a.id=$1 AND a.status=$2 AND p.approval_status=a.status AND NOT p.is_active
	 AND p.price_value=2800 AND n.payload->>'panel'='supplier' AND n.payload->>'supplier_id'=s.id
	 AND n.payload->>'status'=a.status
	 AND ($2<>'rejected' OR (a.rejection_reason='اصلاح شود' AND p.rejection_reason=a.rejection_reason))`, id, status).Scan(&count)
	if err != nil || count != 1 {
		t.Fatalf("expected one matching decision and result, got %d (%v)", count, err)
	}
}
