package repository

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"testing"

	"github.com/google/uuid"
)

func TestSupplierDefaultWarehouseIsScopedAndResolvesGeo(t *testing.T) {
	// Keep the warehouse migration independent of older fixtures that
	// replace the shared supplier_warehouses table with reduced schemas.
	root := operationsDB(t)
	schema := "supplier_default_warehouse_" + uuid.NewString()[:8]
	opsExec(t, root, `CREATE SCHEMA `+schema)
	t.Cleanup(func() { _, _ = root.Exec(`DROP SCHEMA ` + schema + ` CASCADE`) })
	db := openMigrationFixture(t, schema)
	opsExec(t, db, `CREATE TABLE suppliers(id VARCHAR(50) PRIMARY KEY, name TEXT);
		CREATE TABLE supplier_warehouses (
			id TEXT PRIMARY KEY, supplier_id VARCHAR(50) NOT NULL REFERENCES suppliers(id),
			name TEXT NOT NULL, province_name TEXT NOT NULL, city_name TEXT NOT NULL,
			address TEXT, postal_code VARCHAR(10), phone VARCHAR(20),
			is_active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			tapin_province_id INTEGER, tapin_city_id INTEGER
		)`)
	migration, err := os.ReadFile("../../migrations/202611280001_supplier_default_warehouse.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	opsExec(t, db, string(migration))
	ctx := context.Background()
	first, other := "dw-"+uuid.NewString(), "dw-"+uuid.NewString()
	opsExec(t, db, `INSERT INTO suppliers(id,name) VALUES($1,'Default origin test'),($2,'Other supplier')`, first, other)
	opsExec(t, db, `INSERT INTO supplier_warehouses(id,supplier_id,name,province_name,city_name,tapin_province_id,tapin_city_id,created_at)
		VALUES ($1,$4,'First','Province','City',11,101,now()-interval '1 day'),
		($2,$4,'Second','Province','City',22,202,now()),($3,$5,'Foreign','Province','City',33,303,now())`,
		first+"-a", first+"-b", other+"-a", first, other)

	repo, tapinRepo := NewSupplierRepository(db), NewTapinRepository(db)
	checkDefault := func(id string, code int) {
		t.Helper()
		geo, err := tapinRepo.GetSupplierDefaultWarehouseGeo(ctx, first)
		if err != nil || geo == nil || geo.ID != id || geo.TapinCityID != code {
			t.Fatalf("unexpected default: %+v, %v", geo, err)
		}
	}
	checkDefault(first+"-a", 101)
	if err := repo.SetSupplierDefaultWarehouse(ctx, first, other+"-a"); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("foreign warehouse selection returned %v", err)
	}
	if err := repo.SetSupplierDefaultWarehouse(ctx, first, first+"-b"); err != nil {
		t.Fatal(err)
	}
	checkDefault(first+"-b", 202)
	warehouses, err := repo.ListSupplierWarehouses(ctx, first)
	if err != nil || len(warehouses) != 2 || warehouses[0].ID != first+"-b" || !warehouses[0].IsDefault || warehouses[1].IsDefault {
		t.Fatalf("warehouse default flags: %+v, %v", warehouses, err)
	}
	opsExec(t, db, `UPDATE supplier_warehouses SET is_active=false WHERE id=$1`, first+"-b")
	checkDefault(first+"-a", 101)
}
