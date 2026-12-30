package repository

import (
	"context"
	"errors"
	"os"
	"reflect"
	"strings"
	"testing"
)

func TestSettlementAccountValidation(t *testing.T) {
	input := SettlementAccountInput{
		AccountHolder: "  علی رضایی  ",
		CardNumber:    "۶۰۳۷-٩٩١٢ ۳۴۵۶ ۷۸۹۳",
		Shaba:         "ir۸۲۰۵-۴۰۱۰۲۶۸۰۰۲۰۸۱۷۹۰۹۰۰۲",
	}
	got, err := normalizeSettlementAccount(input)
	if err != nil || got.AccountHolder != "علی رضایی" || got.CardLast4 != "7893" || got.Shaba != "IR820540102680020817909002" || got.BankName != "بانک پارسیان" {
		t.Fatalf("unexpected normalized synthetic account: %#v, %v", got, err)
	}
	for _, invalid := range []SettlementAccountInput{
		{"", input.CardNumber, input.Shaba},
		{strings.Repeat("آ", 101), input.CardNumber, input.Shaba},
		{input.AccountHolder, "6037991234567894", input.Shaba},
		{input.AccountHolder, strings.Repeat("0", 16), input.Shaba},
		{input.AccountHolder, input.CardNumber, "IR820540102680020817909003"},
	} {
		if _, err := normalizeSettlementAccount(invalid); !errors.Is(err, ErrInvalidSettlementAccount) {
			t.Errorf("invalid settlement account accepted: %v", err)
		}
	}
}

func TestSupplierSettlementAccountsKeepWithdrawalDestination(t *testing.T) {
	db := openFinanceBalanceDB(t)
	seedFinanceBalance(t, db, "bank-profile", 10000000)
	opsExec(t, db, `UPDATE order_items SET wholesale_cost=1000000 WHERE order_id='order-bank-profile';
		INSERT INTO suppliers(id) VALUES('bank-profile-other');
		DROP TABLE IF EXISTS supplier_settlement_accounts`)
	migration, err := os.ReadFile("../../migrations/202611280003_supplier_settlement_accounts.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	opsExec(t, db, string(migration))
	ctx := context.Background()
	const supplier = "supplier-bank-profile"
	opsExec(t, db, `INSERT INTO users(id,mobile,role,is_active) VALUES(gen_random_uuid(),'09000009111','finance',true)`)
	const other = "bank-profile-other"
	const shaba = "IR820540102680020817909002"
	const holder = "Synthetic Account Holder"
	const card = "6037991234567893"
	oldCipher := NewSettlementAccountCipher("test-only-old-key", "")
	repo := NewSupplierRepository(db).WithSettlementAccountCipher(oldCipher)
	legacy, err := repo.RequestSettlement(ctx, supplier, 10, shaba, "legacy bank", "Legacy Account Holder", "legacy-key")
	if err != nil {
		t.Fatal(err)
	}
	account, err := repo.AddSettlementAccount(ctx, supplier, SettlementAccountInput{holder, card, shaba})
	if err != nil || account.ShabaLast4 != "9002" || account.CardLast4 != "7893" {
		t.Fatalf("account suffixes missing: %#v, %v", account, err)
	}
	second, err := repo.AddSettlementAccount(ctx, supplier, SettlementAccountInput{"Second holder", "6221060000000004", "IR050170000000123456789012"})
	if err != nil || second.ID == account.ID {
		t.Fatalf("second account was not saved separately: %#v, %v", second, err)
	}
	if retry, err := repo.AddSettlementAccount(ctx, supplier, SettlementAccountInput{holder, card, shaba}); err != nil || retry.ID != account.ID {
		t.Fatalf("same account was not replayed: %#v, %v", retry, err)
	}
	if accounts, err := repo.ListSettlementAccounts(ctx, other); err != nil || len(accounts) != 0 {
		t.Fatalf("account listed outside its supplier: %d, %v", len(accounts), err)
	}
	if _, err := repo.RequestSettlementToAccount(ctx, other, 10, account.ID, "foreign-key"); !errors.Is(err, ErrSettlementAccountNotFound) {
		t.Fatalf("foreign account selection returned %v", err)
	}
	var ciphertext string
	if err := db.QueryRow(`SELECT details FROM supplier_settlement_accounts WHERE id=$1`, account.ID).Scan(&ciphertext); err != nil || strings.Contains(ciphertext, holder) || strings.Contains(ciphertext, shaba) || strings.Contains(ciphertext, card) {
		t.Fatal("private bank data was not encrypted")
	}
	plain, err := oldCipher.vault.DecryptToken(ciphertext)
	if err != nil || strings.Contains(plain, card) {
		t.Fatal("stored profile contains the full card number or cannot be decrypted")
	}
	if _, err := oldCipher.open(other, account.ID, ciphertext); err == nil {
		t.Fatal("profile ciphertext was accepted under another supplier")
	}
	rotating := NewSupplierRepository(db).WithSettlementAccountCipher(NewSettlementAccountCipher("test-only-new-key", "test-only-old-key"))
	if err := rotating.RotateSettlementAccountCipher(ctx); err != nil {
		t.Fatal(err)
	}
	repo.WithSettlementAccountCipher(NewSettlementAccountCipher("test-only-new-key", ""))
	accounts, err := repo.ListSettlementAccounts(ctx, supplier)
	if err != nil || !reflect.DeepEqual(accounts, []SupplierSettlementAccount{second, account}) {
		t.Fatalf("accounts did not survive key rotation: %d, %v", len(accounts), err)
	}
	request, err := repo.RequestSettlementToAccount(ctx, supplier, 20, account.ID, "profile-key")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.RequestSettlementToAccount(ctx, supplier, 20, second.ID, "profile-key"); !errors.Is(err, ErrFinanceCommandConflict) {
		t.Fatalf("withdrawal re-used a request key for a different account: %v", err)
	}
	opsExec(t, db, `DELETE FROM supplier_settlement_accounts WHERE id=$1`, account.ID)
	if replay, err := repo.RequestSettlementToAccount(ctx, supplier, 20, account.ID, "profile-key"); err != nil || replay != request {
		t.Fatalf("withdrawal replay lost its original result: %q, %v", replay, err)
	}
	for id, wantHolder := range map[string]string{legacy: "Legacy Account Holder", request: holder} {
		var notices int
		if err := db.QueryRow(`SELECT count(*) FROM notification_outbox n JOIN users u ON n.recipient_user_id=u.id WHERE u.mobile='09000009111' AND n.kind='payout_requested' AND n.payload->>'center_kind'='settlement' AND n.payload->>'center_id'=$1`, id).Scan(&notices); err != nil || notices != 1 {
			t.Fatalf("review notices %d: %v", notices, err)
		}
		var gotShaba, gotHolder string
		if err := db.QueryRow(`SELECT shaba,recipient_name FROM payout_requests WHERE id=$1`, id).Scan(&gotShaba, &gotHolder); err != nil || gotShaba != shaba || gotHolder != wantHolder {
			t.Fatalf("withdrawal snapshot changed: %v", err)
		}
	}
}
