package seeder

import (
	"context"
	"os"
	"testing"

	"github.com/drup/platform/internal/contentpolicy"
	"github.com/drup/platform/internal/testdb"
)

func TestBootstrapDoesNotReplaceReviewedPartnerContracts(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	// Temp tables shadow only this connection. No canonical settings are changed.
	if _, err := db.Exec(`CREATE TEMP TABLE platform_settings (LIKE public.platform_settings INCLUDING ALL);
        CREATE TEMP TABLE categories (LIKE public.categories INCLUDING ALL);
        CREATE TEMP TABLE niches (LIKE public.niches INCLUDING ALL);`); err != nil {
		t.Fatal(err)
	}
	s := NewSeeder(db, "development")
	ctx := context.Background()
	if err := s.SeedBootstrap(ctx); err != nil {
		t.Fatal(err)
	}
	const body = "روی صفحهٔ مرور، نام کالا و تصویر آن کنار هم دیده می‌شوند. در سطر بعد نام شهر و شمارهٔ سفارش نمایش داده می‌شود."
	if _, err := db.Exec(`UPDATE platform_settings SET seller_contract_version=4,supplier_contract_version=5,
        seller_contract_text=$1,supplier_contract_text=$1,seller_contract_approval_digest=$2,
        supplier_contract_approval_digest=$3 WHERE id=1`, body, contentpolicy.PartnerContractDigest("seller", 4, body), contentpolicy.PartnerContractDigest("supplier", 5, body)); err != nil {
		t.Fatal(err)
	}
	if err := s.SeedBootstrap(ctx); err != nil {
		t.Fatal(err)
	}
	var intact bool
	if err := db.QueryRow(`SELECT seller_contract_version=4 AND supplier_contract_version=5 AND seller_contract_text=$1 AND supplier_contract_text=$1
        AND seller_contract_approval_digest=$2 AND supplier_contract_approval_digest=$3 FROM platform_settings WHERE id=1`, body,
		contentpolicy.PartnerContractDigest("seller", 4, body), contentpolicy.PartnerContractDigest("supplier", 5, body)).Scan(&intact); err != nil || !intact {
		t.Fatalf("bootstrap replaced existing contracts: %v", err)
	}
}
