package repository

import (
	"testing"

	"github.com/drup/platform/internal/domain"
	"github.com/google/uuid"
)

func TestStoreRegistrationCommitsStoreAndCapabilityTogether(t *testing.T) {
	db, ctx := supplierGapsRepoSetup(t)
	repo := NewStoreRepository(db)
	owner := uuid.NewString()
	if _, err := db.ExecContext(ctx, `INSERT INTO users (id, mobile) VALUES ($1, '09125558899')`, owner); err != nil {
		t.Fatal(err)
	}
	store := domain.Store{
		ID: "store-atomic", Slug: "store-atomic", Name: "Fixture", OwnerName: "Fixture",
		OwnerUserID: &owner, OwnerType: "dropshipper",
	}
	if _, err := db.ExecContext(ctx, `ALTER TABLE user_capabilities
		ADD CONSTRAINT fixture_deny_ownership CHECK (source_type <> 'store_ownership')`); err != nil {
		t.Fatal(err)
	}
	if err := repo.RegisterStore(ctx, &store, ""); err == nil {
		t.Fatal("registration succeeded without seller access")
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM stores WHERE id = $1`, store.ID).Scan(&count); err != nil || count != 0 {
		t.Fatalf("failed registration left %d stores: %v", count, err)
	}
	if _, err := db.ExecContext(ctx, `ALTER TABLE user_capabilities DROP CONSTRAINT fixture_deny_ownership`); err != nil {
		t.Fatal(err)
	}
	if err := repo.RegisterStore(ctx, &store, ""); err != nil {
		t.Fatalf("retry after rollback: %v", err)
	}
	var sourceID string
	if err := db.QueryRowContext(ctx, `SELECT source_id FROM user_capabilities
		WHERE user_id = $1 AND capability = 'seller' AND status = 'active'`, owner).Scan(&sourceID); err != nil || sourceID != store.ID {
		t.Fatalf("seller grant does not match registered store: %q, %v", sourceID, err)
	}
	if store.ActivePlanID != "trial" {
		t.Fatalf("expected trial plan for first store, got %q", store.ActivePlanID)
	}
}
