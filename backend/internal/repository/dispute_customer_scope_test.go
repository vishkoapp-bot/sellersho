package repository

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"testing"

	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

// A customer may only open a dispute against an order owned by that account.
// This integration test runs against the same disposable migrated database
// used by the repository's finance-flow tests when FINANCE_TEST_DATABASE_URL
// is configured; it is skipped in local environments without that database.
func TestCreateCustomerDisputeRejectsUnownedOrder(t *testing.T) {
	db := openFinanceRepositoryTestDB(t)
	defer db.Close()

	const orderID = "scope-order-unowned"
	ownerID := uuid.NewString()
	otherID := uuid.NewString()
	cleanupFinanceScopeFixture(t, db, orderID, ownerID, otherID)
	if _, err := db.Exec(`
		INSERT INTO users(id, mobile, full_name, role, is_active)
		VALUES ($1, '09120000001', 'مالک سفارش', 'customer', TRUE),
		       ($2, '09120000002', 'کاربر دیگر', 'customer', TRUE)
		ON CONFLICT (id) DO NOTHING`, ownerID, otherID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`
		INSERT INTO orders(id, order_number, customer_user_id, customer_full_name, status, store_id)
		VALUES ($1, 'SCOPE-ORDER', $2, 'مالک سفارش', 'shipped', 'scope-store')`, orderID, ownerID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cleanupFinanceScopeFixture(t, db, orderID, ownerID, otherID) })

	repo := NewFinanceRepository(db)
	err := repo.CreateCustomerDispute(context.Background(), domain.Dispute{
		ID: "scope-dispute-unowned", OrderID: orderID, Type: "delivery_undelivered",
		ProductTitle: "کالای آزمون", ClaimAmount: 1000, Reason: "آزمون مالکیت",
	}, otherID)
	if !errors.Is(err, ErrDisputeOrderNotOwned) {
		t.Fatalf("CreateCustomerDispute error = %v, want ErrDisputeOrderNotOwned", err)
	}
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM disputes WHERE id='scope-dispute-unowned'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("unowned customer dispute inserted: %d", count)
	}
}

func openFinanceRepositoryTestDB(t *testing.T) *sql.DB {
	t.Helper()
	dsn := os.Getenv("FINANCE_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("FINANCE_TEST_DATABASE_URL must point at a migrated disposable finance database")
	}
	db, err := testdb.Open(t, dsn)
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func cleanupFinanceScopeFixture(t *testing.T, db *sql.DB, orderID string, userIDs ...string) {
	t.Helper()
	if _, err := db.Exec(`DELETE FROM disputes WHERE order_id=$1 OR id='scope-dispute-unowned'`, orderID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`DELETE FROM orders WHERE id=$1`, orderID); err != nil {
		t.Fatal(err)
	}
	for _, id := range userIDs {
		if _, err := db.Exec(`DELETE FROM users WHERE id=$1`, id); err != nil {
			t.Fatal(err)
		}
	}
}
