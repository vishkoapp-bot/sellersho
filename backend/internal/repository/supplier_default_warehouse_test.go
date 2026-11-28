package repository

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"testing"

	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

func TestSupplierDefaultWarehouseIsScopedAndResolvesGeo(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	first, other := "dw-"+uuid.NewString(), "dw-"+uuid.NewString()
	opsExec(t, db, `INSERT INTO suppliers(id,name) VALUES($1,'Default origin test'),($2,'Other supplier')`, first, other)
	t.Cleanup(func() { db.Exec(`DELETE FROM suppliers WHERE id IN ($1,$2)`, first, other) })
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
