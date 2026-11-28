package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/drup/platform/internal/bank"
	"github.com/drup/platform/internal/tapin"
	"github.com/google/uuid"
)

var ErrInvalidSettlementAccount = errors.New("invalid supplier settlement account")
var ErrSettlementAccountNotFound = errors.New("supplier settlement account not found")
var errSettlementCipher = errors.New("supplier settlement account encryption unavailable")

type SettlementAccountInput struct {
	AccountHolder string `json:"account_holder"`
	CardNumber    string `json:"card_number"`
	Shaba         string `json:"shaba"`
}

type SupplierSettlementAccount struct {
	ID            string `json:"id"`
	AccountHolder string `json:"account_holder"`
	BankName      string `json:"bank_name"`
	CardLast4     string `json:"card_last4"`
	ShabaLast4    string `json:"shaba_last4"`
}

type settlementAccountDetails struct {
	AccountHolder string `json:"holder"`
	BankName      string `json:"bank"`
	CardLast4     string `json:"cardLast4"`
	Shaba         string `json:"shaba"`
}

func (account settlementAccountDetails) display(id string) SupplierSettlementAccount {
	return SupplierSettlementAccount{
		ID: id, AccountHolder: account.AccountHolder, BankName: account.BankName,
		CardLast4: account.CardLast4, ShabaLast4: account.Shaba[len(account.Shaba)-4:],
	}
}

func normalizeBankDigits(value string) string {
	return strings.Map(func(char rune) rune {
		switch {
		case '۰' <= char && char <= '۹':
			return char - '۰' + '0'
		case '٠' <= char && char <= '٩':
			return char - '٠' + '0'
		case char == '-' || unicode.IsSpace(char):
			return -1
		default:
			return char
		}
	}, value)
}

func validSettlementCard(card string) bool {
	if len(card) != 16 || card == strings.Repeat(card[:1], 16) {
		return false
	}
	sum := 0
	for index, digit := range card {
		if digit < '0' || digit > '9' {
			return false
		}
		value := int(digit - '0')
		if index%2 == 0 {
			value *= 2
			if value > 9 {
				value -= 9
			}
		}
		sum += value
	}
	return sum%10 == 0
}

func normalizeSettlementAccount(input SettlementAccountInput) (settlementAccountDetails, error) {
	invalid := func(message string) (settlementAccountDetails, error) {
		return settlementAccountDetails{}, fmt.Errorf("%w: %s", ErrInvalidSettlementAccount, message)
	}
	holder := strings.TrimSpace(input.AccountHolder)
	if holder == "" || utf8.RuneCountInString(holder) > 100 || strings.IndexFunc(holder, unicode.IsControl) != -1 {
		return invalid("نام صاحب حساب باید بین ۱ تا ۱۰۰ نویسه باشد.")
	}
	card := normalizeBankDigits(input.CardNumber)
	if !validSettlementCard(card) {
		return invalid("شماره کارت بانکی معتبر ۱۶ رقمی را وارد کن.")
	}
	shaba := strings.ToUpper(normalizeBankDigits(input.Shaba))
	if !strings.HasPrefix(shaba, "IR") {
		shaba = "IR" + shaba
	}
	verified := bank.VerifySheba(shaba)
	if !verified.IsValid {
		return invalid("شماره شبا را با IR و ۲۴ رقم معتبر وارد کن.")
	}
	return settlementAccountDetails{holder, verified.BankName, card[len(card)-4:], shaba}, nil
}

type SettlementAccountCipher struct{ vault *tapin.TokenCipher }

func NewSettlementAccountCipher(key, previous string) *SettlementAccountCipher {
	const domain = "supplier-settlement-account:v1:"
	if strings.TrimSpace(key) == "" {
		return nil
	}
	// The production root secret already exists. A separate derivation keeps
	// Tapin ciphertext and settlement ciphertext in different domains.
	vault, _ := tapin.NewTokenCipher(domain + key)
	if strings.TrimSpace(previous) != "" {
		vault.WithPreviousKey(domain + previous)
	}
	return &SettlementAccountCipher{vault: vault}
}

func (r *SupplierRepository) WithSettlementAccountCipher(cipher *SettlementAccountCipher) *SupplierRepository {
	r.settlementCipher = cipher
	return r
}

type storedSettlementAccount struct {
	SupplierID string                   `json:"supplier"`
	ID         string                   `json:"id"`
	Details    settlementAccountDetails `json:"account"`
}

func (c *SettlementAccountCipher) seal(supplierID, id string, details settlementAccountDetails) (string, error) {
	if c == nil {
		return "", errSettlementCipher
	}
	plain, err := json.Marshal(storedSettlementAccount{supplierID, id, details})
	if err != nil {
		return "", err
	}
	return c.vault.EncryptToken(string(plain))
}

func (c *SettlementAccountCipher) open(supplierID, id, ciphertext string) (settlementAccountDetails, error) {
	if c == nil {
		return settlementAccountDetails{}, errSettlementCipher
	}
	plain, err := c.vault.DecryptToken(ciphertext)
	if err != nil {
		return settlementAccountDetails{}, errSettlementCipher
	}
	var account storedSettlementAccount
	if err := json.Unmarshal([]byte(plain), &account); err != nil || account.SupplierID != supplierID || account.ID != id || len(account.Details.Shaba) != 26 {
		return settlementAccountDetails{}, errSettlementCipher
	}
	return account.Details, nil
}

type settlementAccountReader interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func (r *SupplierRepository) readSettlementAccounts(ctx context.Context, db settlementAccountReader, supplierID string, visit func(string, settlementAccountDetails) bool) error {
	rows, err := db.QueryContext(ctx, `SELECT id, details FROM supplier_settlement_accounts WHERE supplier_id=$1 ORDER BY created_at DESC, id DESC`, supplierID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, ciphertext string
		if err := rows.Scan(&id, &ciphertext); err != nil {
			return err
		}
		account, err := r.settlementCipher.open(supplierID, id, ciphertext)
		if err != nil {
			return err
		}
		if !visit(id, account) {
			break
		}
	}
	return rows.Err()
}

func (r *SupplierRepository) ListSettlementAccounts(ctx context.Context, supplierID string) ([]SupplierSettlementAccount, error) {
	accounts := []SupplierSettlementAccount{}
	err := r.readSettlementAccounts(ctx, r.db, supplierID, func(id string, account settlementAccountDetails) bool {
		accounts = append(accounts, account.display(id))
		return true
	})
	return accounts, err
}

func (r *SupplierRepository) AddSettlementAccount(ctx context.Context, supplierID string, input SettlementAccountInput) (SupplierSettlementAccount, error) {
	account, err := normalizeSettlementAccount(input)
	if err != nil {
		return SupplierSettlementAccount{}, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return SupplierSettlementAccount{}, err
	}
	defer tx.Rollback()
	var locks TransactionLockSet
	if err := LockAccountsTx(ctx, tx, &locks, FinancialAccount{Type: "supplier", ID: supplierID}); err != nil {
		return SupplierSettlementAccount{}, err
	}
	var existingID string
	if err := r.readSettlementAccounts(ctx, tx, supplierID, func(id string, existing settlementAccountDetails) bool {
		if existing.Shaba == account.Shaba && existing.AccountHolder == account.AccountHolder && existing.CardLast4 == account.CardLast4 {
			existingID = id
		}
		return existingID == ""
	}); err != nil {
		return SupplierSettlementAccount{}, err
	}
	if existingID != "" {
		return account.display(existingID), nil
	}
	id := uuid.NewString()
	ciphertext, err := r.settlementCipher.seal(supplierID, id, account)
	if err != nil {
		return SupplierSettlementAccount{}, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO supplier_settlement_accounts (id, supplier_id, details) VALUES ($1, $2, $3)`, id, supplierID, ciphertext); err != nil {
		return SupplierSettlementAccount{}, err
	}
	if err := tx.Commit(); err != nil {
		return SupplierSettlementAccount{}, err
	}
	return account.display(id), nil
}

func (r *SupplierRepository) settlementAccountTx(ctx context.Context, tx *sql.Tx, supplierID, id string) (settlementAccountDetails, error) {
	var ciphertext string
	err := tx.QueryRowContext(ctx, `SELECT details FROM supplier_settlement_accounts WHERE supplier_id=$1 AND id=$2`, supplierID, id).Scan(&ciphertext)
	if errors.Is(err, sql.ErrNoRows) {
		return settlementAccountDetails{}, ErrSettlementAccountNotFound
	}
	if err != nil {
		return settlementAccountDetails{}, err
	}
	return r.settlementCipher.open(supplierID, id, ciphertext)
}

// RotateSettlementAccountCipher moves encrypted profiles to the current key
// before the old production root secret can be retired.
func (r *SupplierRepository) RotateSettlementAccountCipher(ctx context.Context) error {
	if r.settlementCipher == nil {
		return errSettlementCipher
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `SELECT id, details FROM supplier_settlement_accounts ORDER BY id FOR UPDATE`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var changes []struct{ id, details string }
	for rows.Next() {
		var id, ciphertext string
		if err := rows.Scan(&id, &ciphertext); err != nil {
			return err
		}
		rotated, err := r.settlementCipher.vault.ReencryptToken(ciphertext)
		if err != nil {
			return errSettlementCipher
		}
		if rotated != ciphertext {
			changes = append(changes, struct{ id, details string }{id, rotated})
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if err := rows.Close(); err != nil {
		return err
	}
	for _, change := range changes {
		if _, err := tx.ExecContext(ctx, `UPDATE supplier_settlement_accounts SET details=$2 WHERE id=$1`, change.id, change.details); err != nil {
			return err
		}
	}
	return tx.Commit()
}
