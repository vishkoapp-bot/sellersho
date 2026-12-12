package repository

import (
	"context"
	"errors"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

func TestFinanceRepositoryConfirmCustomerWithdrawal(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	userID := uuid.NewString()
	requestID := uuid.NewString()
	exec(`INSERT INTO users(id,mobile,full_name) VALUES($1,$2,'Withdrawal paid fixture')`, userID, "09000040701")
	t.Cleanup(func() { exec(`DELETE FROM users WHERE id=$1`, userID) })
	exec(`INSERT INTO customer_wallets(customer_id,balance,locked_balance) VALUES($1,10000,6000)`, userID)
	exec(`INSERT INTO customer_withdrawal_requests
		(id,customer_id,customer_name,customer_mobile,account_holder_name,sheba,bank_name,amount,status)
		VALUES($1,$2,'Withdrawal paid fixture','09000040701','Fixture Holder',
		'IR000000000000000000000000','Fixture Bank',6000,'approved')`, requestID, userID)

	transferDate := time.Date(2026, 12, 11, 12, 30, 0, 0, time.UTC)
	repo := NewFinanceRepository(db)
	if err := repo.ConfirmCustomerWithdrawal(ctx, requestID, "TRF-CUSTOMER-001", "finance-user", &transferDate); err != nil {
		t.Fatalf("confirm customer withdrawal: %v", err)
	}
	var status, reference, confirmedBy string
	var balance, locked int64
	var gotTransferDate, confirmedAt time.Time
	if err := db.QueryRowContext(ctx, `SELECT status,transfer_reference,transfer_confirmed_by,
		transfer_date,transfer_confirmed_at FROM customer_withdrawal_requests WHERE id=$1`, requestID).
		Scan(&status, &reference, &confirmedBy, &gotTransferDate, &confirmedAt); err != nil {
		t.Fatal(err)
	}
	if status != "paid" || reference != "TRF-CUSTOMER-001" || confirmedBy != "finance-user" ||
		!gotTransferDate.Equal(transferDate) || confirmedAt.IsZero() {
		t.Fatalf("wrong paid metadata: status=%q reference=%q operator=%q date=%s confirmed=%s",
			status, reference, confirmedBy, gotTransferDate, confirmedAt)
	}
	if err := db.QueryRowContext(ctx, `SELECT balance,locked_balance FROM customer_wallets WHERE customer_id=$1`, userID).
		Scan(&balance, &locked); err != nil {
		t.Fatal(err)
	}
	if balance != 4000 || locked != 0 {
		t.Fatalf("wallet after paid = balance %d locked %d, want 4000/0", balance, locked)
	}

	// Retrying the same transfer is idempotent and must not debit the wallet again.
	if err := repo.ConfirmCustomerWithdrawal(ctx, requestID, "TRF-CUSTOMER-001", "finance-retry", nil); err != nil {
		t.Fatalf("same-reference replay: %v", err)
	}
	if err := db.QueryRowContext(ctx, `SELECT balance,locked_balance FROM customer_wallets WHERE customer_id=$1`, userID).
		Scan(&balance, &locked); err != nil {
		t.Fatal(err)
	}
	if balance != 4000 || locked != 0 {
		t.Fatalf("wallet after replay = balance %d locked %d, want 4000/0", balance, locked)
	}
	if err := repo.ConfirmCustomerWithdrawal(ctx, requestID, "TRF-CUSTOMER-DIFFERENT", "finance-user", nil); !errors.Is(err, ErrCustomerWithdrawalTransferConflict) {
		t.Fatalf("different-reference replay error = %v, want ErrCustomerWithdrawalTransferConflict", err)
	}
}

func TestFinanceRepositoryConfirmCustomerWithdrawalRequiresApproval(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	userID := uuid.NewString()
	requestID := uuid.NewString()
	exec(`INSERT INTO users(id,mobile,full_name) VALUES($1,$2,'Withdrawal state fixture')`, userID, "09000040702")
	t.Cleanup(func() { exec(`DELETE FROM users WHERE id=$1`, userID) })
	exec(`INSERT INTO customer_wallets(customer_id,balance,locked_balance) VALUES($1,10000,6000)`, userID)
	exec(`INSERT INTO customer_withdrawal_requests
		(id,customer_id,customer_name,customer_mobile,account_holder_name,sheba,bank_name,amount,status)
		VALUES($1,$2,'Withdrawal state fixture','09000040702','Fixture Holder',
		'IR000000000000000000000000','Fixture Bank',6000,'pending')`, requestID, userID)

	err = NewFinanceRepository(db).ConfirmCustomerWithdrawal(ctx, requestID, "TRF-CUSTOMER-002", "finance-user", nil)
	if !errors.Is(err, ErrCustomerWithdrawalState) {
		t.Fatalf("pending confirmation error = %v, want ErrCustomerWithdrawalState", err)
	}
	var balance, locked int64
	if err := db.QueryRowContext(ctx, `SELECT balance,locked_balance FROM customer_wallets WHERE customer_id=$1`, userID).
		Scan(&balance, &locked); err != nil {
		t.Fatal(err)
	}
	if balance != 10000 || locked != 6000 {
		t.Fatalf("wallet after rejected confirmation = balance %d locked %d, want 10000/6000", balance, locked)
	}
}

func TestFinanceRepositoryConfirmCustomerWithdrawalConcurrentReplayDebitsOnce(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.ExecContext(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	userID := uuid.NewString()
	requestID := uuid.NewString()
	exec(`INSERT INTO users(id,mobile,full_name) VALUES($1,$2,'Withdrawal concurrency fixture')`, userID, "09000040703")
	t.Cleanup(func() { exec(`DELETE FROM users WHERE id=$1`, userID) })
	exec(`INSERT INTO customer_wallets(customer_id,balance,locked_balance) VALUES($1,10000,6000)`, userID)
	exec(`INSERT INTO customer_withdrawal_requests
		(id,customer_id,customer_name,customer_mobile,account_holder_name,sheba,bank_name,amount,status)
		VALUES($1,$2,'Withdrawal concurrency fixture','09000040703','Fixture Holder',
		'IR000000000000000000000000','Fixture Bank',6000,'approved')`, requestID, userID)

	repo := NewFinanceRepository(db)
	results := make(chan error, 2)
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results <- repo.ConfirmCustomerWithdrawal(ctx, requestID, "TRF-CUSTOMER-CONCURRENT", "finance-user", nil)
		}()
	}
	wg.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Fatalf("same-reference concurrent confirmation: %v", err)
		}
	}
	var balance, locked int64
	if err := db.QueryRowContext(ctx, `SELECT balance,locked_balance FROM customer_wallets WHERE customer_id=$1`, userID).
		Scan(&balance, &locked); err != nil {
		t.Fatal(err)
	}
	if balance != 4000 || locked != 0 {
		t.Fatalf("wallet after concurrent confirmation = balance %d locked %d, want 4000/0", balance, locked)
	}
}
