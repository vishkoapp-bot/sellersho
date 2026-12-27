package repository

import (
	"errors"
	"testing"

	"github.com/google/uuid"
)

// Roadmap step 4 is per-store and durable: sharing store A must not tick
// store B, an organic seller (no campaign attribution) still gets the
// tick, and ever-had-an-order is not a 31-day window.
func TestStoreLinkShareIsPerStoreAndDurable(t *testing.T) {
	db, ctx := supplierGapsRepoSetup(t)
	if _, err := db.ExecContext(ctx, `
		CREATE TABLE store_link_shares (
			store_id varchar(50) PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
			shared_at timestamptz NOT NULL DEFAULT now());
		CREATE TABLE store_addresses (slug text, store_id text);
		CREATE TABLE store_view_daily (store_slug text, views int);
		CREATE TABLE orders (id varchar(50) PRIMARY KEY, store_id varchar(50), payment_status text, status text);`); err != nil {
		t.Fatal(err)
	}
	owner := uuid.NewString()
	for _, store := range [][2]string{{"store-a", "shop-a"}, {"store-b", "shop-b"}} {
		if _, err := db.ExecContext(ctx,
			`INSERT INTO stores (id, slug, owner_user_id) VALUES ($1,$2,$3)`,
			store[0], store[1], owner); err != nil {
			t.Fatal(err)
		}
	}
	repo := NewStoreRepository(db)

	signals, err := repo.StoreSetupSignals(ctx, owner, "shop-a")
	if err != nil || signals.LinkShared || signals.HasOrders {
		t.Fatalf("fresh store signals = %+v, err %v", signals, err)
	}
	if err := repo.RecordStoreLinkShare(ctx, owner, "shop-a"); err != nil {
		t.Fatal(err)
	}
	// Idempotent second share.
	if err := repo.RecordStoreLinkShare(ctx, owner, "shop-a"); err != nil {
		t.Fatal(err)
	}
	signals, err = repo.StoreSetupSignals(ctx, owner, "shop-a")
	if err != nil || !signals.LinkShared {
		t.Fatalf("shared store signals = %+v, err %v", signals, err)
	}
	signals, err = repo.StoreSetupSignals(ctx, owner, "shop-b")
	if err != nil || signals.LinkShared {
		t.Fatalf("sibling store must stay unticked: %+v, err %v", signals, err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO store_addresses VALUES ('old-b','store-b'); INSERT INTO store_view_daily VALUES ('old-b',1); INSERT INTO orders VALUES ('order-1','store-b','paid','delivered')`); err != nil {
		t.Fatal(err)
	}
	signals, err = repo.StoreSetupSignals(ctx, owner, "shop-b")
	if err != nil || !signals.HasOrders || !signals.Visited || !signals.Paid {
		t.Fatalf("ever-had-order signal = %+v, err %v", signals, err)
	}
	if err := repo.RecordStoreLinkShare(ctx, uuid.NewString(), "shop-a"); !errors.Is(err, ErrStoreNotOwned) {
		t.Fatalf("stranger share err = %v, want ErrStoreNotOwned", err)
	}
}
