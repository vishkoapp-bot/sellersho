package repository

import (
	"context"
	"fmt"
	"os"
	"testing"

	"github.com/drup/platform/internal/testdb"
)

// Observe actual aggregation work through a volatile view. Even when a page
// has one product, aggregating the full variant table can dominate the read.
func TestCatalogBoundedFingerprint(t *testing.T) {
	fx := perf01FixtureSetup(t)
	ctx := context.Background()
	_, err := fx.tx.ExecContext(ctx, `ALTER TABLE product_variants RENAME TO source_variants;
        CREATE SEQUENCE variant_reads;
        CREATE VIEW product_variants AS SELECT v.* FROM source_variants v WHERE nextval('variant_reads') > 0`)
	if err != nil {
		t.Fatal(err)
	}
	for _, scoped := range []bool{false, true} {
		if _, err := fx.tx.ExecContext(ctx, `ALTER SEQUENCE variant_reads RESTART WITH 1`); err != nil {
			t.Fatal(err)
		}
		id := perf01ProdID(4)
		fp, err := fx.repo.catalogFingerprintsTx(ctx, fx.tx, fx.storeA.ID, scoped, []string{id})
		if err != nil || fp[id] == "" {
			t.Fatalf("fingerprint absent: %v", err)
		}
		var reads int
		if err := fx.tx.QueryRowContext(ctx, "SELECT last_value FROM variant_reads").Scan(&reads); err != nil {
			t.Fatal(err)
		}
		if reads != 2 {
			t.Errorf("scoped=%v read %d variants for product with two variants", scoped, reads)
		}
	}
}

func TestCatalogRefreshBatch(t *testing.T) {
	fx := perf01FixtureSetup(t)
	ctx := context.Background()
	_, err := fx.tx.ExecContext(ctx, `CREATE SEQUENCE refresh_statements;
    CREATE FUNCTION count_refresh() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        PERFORM nextval('refresh_statements'); RETURN NULL;
    END $$;
    CREATE TRIGGER count_refresh AFTER INSERT ON catalog_public_prices FOR EACH STATEMENT EXECUTE FUNCTION count_refresh()`)
	if err != nil {
		t.Fatal(err)
	}
	ids := []string{perf01ProdID(1), perf01ProdID(2), perf01ProdID(3), perf01ProdID(4)}
	rev := fx.refreshAll(t, fx.central, ids)
	if got := fx.refreshAll(t, fx.central, ids); got != rev {
		t.Fatalf("revision changed on unchanged prices %d -> %d", rev, got)
	}
	var writes, rows int
	if err := fx.tx.QueryRowContext(ctx, "SELECT last_value,(SELECT COUNT(*) FROM catalog_public_prices) FROM refresh_statements").Scan(&writes, &rows); err != nil {
		t.Fatal(err)
	}
	if writes > 2 || rows != 4 {
		t.Fatalf("two refreshes of four prices used %d insert statements and left %d rows", writes, rows)
	}
}

func TestSearchWithoutDescription(t *testing.T) {
	fx := perf01FixtureSetup(t)
	ctx := context.Background()
	if _, err := fx.tx.ExecContext(ctx, "ALTER TABLE products DROP COLUMN description"); err != nil {
		t.Fatal(err)
	}
	var args []any
	predicate, _ := buildSearchCondition("shoe", func(v any) string { args = append(args, v); return fmt.Sprintf("$%d", len(args)) }, false)
	var count int
	if err := fx.tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM products p WHERE "+predicate, args...).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 20 {
		t.Fatalf("expected 20 matching titles, got %d", count)
	}
}

func TestCatalogBrandLookup(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	ctx := context.Background()
	_, err = db.ExecContext(ctx, `CREATE TEMP TABLE dk_category_brands (LIKE public.dk_category_brands INCLUDING ALL);
 INSERT INTO dk_category_brands(category_id,dk_brand_id,code,title_fa,title_en)
 VALUES ('b',7,'late','Z','Z'),('a',7,'first','A','A'),('b',9,NULL,'B',NULL),('a',9,NULL,'B',NULL)`)
	if err != nil {
		t.Fatal(err)
	}
	brands, err := NewCatalogRepository(db).GetBrands(ctx)
	if err != nil || len(brands) != 2 || brands[0].ID != 7 || brands[0].Code != "first" || brands[1].ID != 9 || brands[1].TitleEn != "" {
		t.Fatalf("unexpected brands: %+v, %v", brands, err)
	}
	var indexed bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT FROM pg_index WHERE indrelid='dk_category_brands'::regclass AND pg_get_indexdef(indexrelid) LIKE '%(dk_brand_id, title_fa%')`).Scan(&indexed); err != nil || !indexed {
		t.Fatalf("brand lookup lacks ordered index: %v", err)
	}
}
