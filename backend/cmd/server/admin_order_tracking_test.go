package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

func TestAdminOrderTrackingPage(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	jwt := auth.NewJWTService(strings.Repeat("s", 32))
	repo := repository.NewOrderRepository(db)
	handler := RequireRoles(jwt, "admin")(func(w http.ResponseWriter, r *http.Request) {
		if supplierID, ok := strings.CutPrefix(r.URL.Path, "/api/v1/admin/suppliers/"); ok {
			serveAdminOrderTracking(w, r, repo, strings.TrimSuffix(supplierID, "/orders"))
			return
		}
		handleAdminOrderTracking(w, r, repo)
	})
	tokenFor := func(role string) string {
		t.Helper()
		token, err := jwt.GenerateToken(uuid.NewString(), "09123456789", "Admin order test", role, time.Hour)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	request := func(method, token, query string, status int) repository.ListPage[repository.AdminTrackedOrder] {
		t.Helper()
		path := "/api/v1/admin/orders" + query
		if strings.HasPrefix(query, "/") {
			path = query
		}
		r := httptest.NewRequest(method, path, nil)
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		handler(w, r)
		if w.Code != status {
			t.Fatalf("got HTTP %d, want %d: %s", w.Code, status, w.Body.String())
		}
		var page repository.ListPage[repository.AdminTrackedOrder]
		if status == http.StatusOK {
			if err := json.Unmarshal(w.Body.Bytes(), &page); err != nil || page.Items == nil {
				t.Fatalf("invalid page: %s (%v)", w.Body.String(), err)
			}
			for _, sensitive := range []string{"fixture-private-name", "09000000000", "fixture-private-address", "0000000000", "fixture-private-shop"} {
				if strings.Contains(w.Body.String(), sensitive) {
					t.Fatal("response contains customer contact details")
				}
			}
		}
		return page
	}
	request(http.MethodGet, "", "", http.StatusUnauthorized)
	for _, role := range []string{"customer", "seller", "supplier", "finance_specialist", "support_specialist", "logistics_specialist"} {
		request(http.MethodGet, tokenFor(role), "", http.StatusForbidden)
	}
	admin := tokenFor("admin")
	super := tokenFor("super_admin")
	request(http.MethodPost, admin, "", http.StatusMethodNotAllowed)
	for _, query := range []string{"?cursor=bad", "?limit=-1", "?status=invalid"} {
		request(http.MethodGet, admin, query, http.StatusBadRequest)
	}

	orderTime := time.Now().UTC().Add(time.Hour).Truncate(time.Second)
	seed := func(status, method string, at time.Time) string {
		t.Helper()
		id := "AO-" + strings.ToUpper(uuid.NewString()[:8])
		_, err := db.Exec(`INSERT INTO orders
			(id, order_number, store_id, store_name, customer_full_name, customer_phone, customer_province, customer_city, customer_address,
			customer_postal_code, tracking_code, payable_amount, total_amount, payment_status, status, fulfillment_method, created_at)
			VALUES ($1,$1,(SELECT id FROM stores ORDER BY id LIMIT 1),'Fixture Store','fixture-private-name','09000000000','Tehran','Tehran',
			'fixture-private-address','0000000000',$5,100000,100000,'paid',$2,$3,$4)`, id, status, method, at, "TRK-"+id)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if _, err := db.Exec(`DELETE FROM supplier_shipments WHERE order_id=$1`, id); err != nil {
				t.Error(err)
			}
			if _, err := db.Exec(`DELETE FROM orders WHERE id=$1`, id); err != nil {
				t.Error(err)
			}
		})
		return id
	}
	newest := seed("packed", "mixed", orderTime)
	second := seed("processing", "warehouse", orderTime.Add(-time.Minute))
	seed("shipped", "warehouse", orderTime.Add(time.Minute))
	legacyTrack := strings.Map(func(r rune) rune { return '۰' + r - '0' }, strconv.FormatInt(time.Now().UnixNano(), 10))
	if _, err := db.Exec(`UPDATE orders SET tracking_number=$2 WHERE id=$1`, second, legacyTrack); err != nil {
		t.Fatal(err)
	}
	track := strconv.FormatInt(time.Now().UnixNano(), 10)
	localizedTrack := strings.Map(func(r rune) rune { return '۰' + r - '0' }, track)
	_, err = db.Exec(`INSERT INTO supplier_shipments (id, order_id, supplier_id, shipping_address, customer_phone, customer_name, carrier, tracking_number, status, shipped_at)
		VALUES ($1,$2,(SELECT id FROM suppliers ORDER BY id LIMIT 1),'{}','09000000000','fixture-private-name','Post',$3,'shipped',NOW())`, "shipment-"+newest, newest, track)
	if err != nil {
		t.Fatal(err)
	}

	first := request(http.MethodGet, admin, "?status=preparing&limit=1", http.StatusOK)
	if len(first.Items) != 1 || first.Items[0].ID != newest || !first.HasMore || first.NextCursor == "" {
		t.Fatalf("unexpected first page: %+v", first)
	}
	if shipments := first.Items[0].SupplierShipments; len(shipments) != 1 || shipments[0].TrackingNumber != track || shipments[0].Carrier != "Post" {
		t.Fatalf("expected shipment tracking details: %+v", shipments)
	}
	page2 := request(http.MethodGet, super, "?status=preparing&limit=1&cursor="+url.QueryEscape(first.NextCursor), http.StatusOK)
	if len(page2.Items) != 1 || page2.Items[0].ID != second {
		t.Fatalf("unexpected second page: %+v", page2)
	}
	for _, search := range []string{strings.ToLower(newest), "TRK-" + newest, localizedTrack} {
		result := request(http.MethodGet, admin, "?search="+url.QueryEscape(search), http.StatusOK)
		if len(result.Items) != 1 || result.Items[0].ID != newest || result.HasMore {
			t.Fatalf("unexpected search for %q: %+v", search, result)
		}
	}
	if got := request(http.MethodGet, admin, "?search="+url.QueryEscape(legacyTrack), http.StatusOK); len(got.Items) != 1 || got.Items[0].ID != second {
		t.Fatalf("legacy Persian tracking number was not found: %+v", got)
	}
	if got := request(http.MethodGet, super, "?search="+track+"&status=shipped", http.StatusOK); len(got.Items) != 0 {
		t.Fatalf("search ignored status filter: %+v", got)
	}
	owner, other := supplierFlowSeed(t, db), supplierFlowSeed(t, db)
	for _, line := range []struct{ order, product string }{{newest, owner.product}, {newest, other.product}, {second, other.product}} {
		if _, err := db.Exec(`INSERT INTO order_items(order_id,product_id,quantity,wholesale_cost,platform_fee,seller_margin,final_unit_price) VALUES($1,$2,2,1000,0,500,1500)`, line.order, line.product); err != nil {
			t.Fatal(err)
		}
	}
	ownerTrack := "owner-" + newest
	if _, err := db.Exec(`INSERT INTO supplier_shipments (id,order_id,supplier_id,shipping_address,customer_phone,customer_name,carrier,tracking_number,status)
		VALUES ($1,$2,$3,'{}','09000000000','fixture-private-name','Post',$4,'shipped')`, "leg-"+newest, newest, owner.supplier, ownerTrack); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO order_item_origins(id,order_id,order_item_id,leg_index,origin_type,supplier_id,origin_label,quantity)
		SELECT 'origin-' || id,order_id,id,0,'legacy',$3,'Archived supplier',quantity FROM order_items WHERE order_id=$1 AND product_id=$2`, newest, owner.product, owner.supplier); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE products SET supplier_id=$2 WHERE id=$1`, owner.product, other.supplier); err != nil {
		t.Fatal(err)
	}
	counts, err := repository.NewSupplierRepository(db).GetSupplierDetailCounts(context.Background(), owner.supplier)
	if err != nil || counts.Orders.Total != 1 || counts.Orders.Paid != 1 || counts.Orders.DirectShipmentsByStatus["shipped"] != 1 {
		t.Fatalf("supplier order counters differ from recorded item origins: %+v (%v)", counts, err)
	}
	path := "/api/v1/admin/suppliers/" + owner.supplier + "/orders"
	request(http.MethodGet, tokenFor("supplier"), path, http.StatusForbidden)
	request(http.MethodGet, admin, path+"?shipmentStatus=shipped", http.StatusBadRequest)
	for _, filter := range []string{"?subset=paid", "?subset=direct&shipmentStatus=shipped&search=" + ownerTrack, ""} {
		got := request(http.MethodGet, admin, path+filter, http.StatusOK)
		if len(got.Items) != 1 || got.Items[0].ID != newest || got.Items[0].PaymentStatus != "paid" {
			t.Fatalf("supplier order scope failed for %q: %+v", filter, got)
		}
		order := got.Items[0]
		if len(order.SupplierItems) != 1 || order.SupplierItems[0].Quantity != 2 || order.SupplierItems[0].UnitPrice != 1500 ||
			len(order.SupplierShipments) != 1 || order.SupplierShipments[0].TrackingNumber != ownerTrack {
			t.Fatalf("supplier order detail included another supplier's items or shipments: %+v", order)
		}
	}
	if got := request(http.MethodGet, admin, path+"?search="+track, http.StatusOK); len(got.Items) != 0 {
		t.Fatalf("other supplier's shipment number matched: %+v", got)
	}

	reference := "REF-" + second
	if _, err := db.Exec(`INSERT INTO supplier_shipments (id,order_id,supplier_id,shipping_address,customer_phone,customer_name,status,tapin_register_attempted_at,tapin_register_attempt)
		VALUES ($1,$2,$3,'{}','09000000000','fixture-private-name','processing',NOW(),jsonb_build_object('reference',$4::text,'shopId','fixture-private-shop'))`, "tapin-"+second, second, owner.supplier, reference); err != nil {
		t.Fatal(err)
	}
	query := "?status=tapin_review&search=" + second
	for _, prefix := range []string{"/api/v1/admin/orders", path} {
		got := request(http.MethodGet, admin, prefix+query, http.StatusOK)
		if len(got.Items) != 1 || got.Items[0].ID != second || len(got.Items[0].SupplierShipments) != 1 ||
			!got.Items[0].SupplierShipments[0].TapinReview || got.Items[0].SupplierShipments[0].TapinReference != reference {
			t.Fatalf("missing unresolved shipment reference: %+v", got)
		}
	}
	if got := request(http.MethodGet, admin, "/api/v1/admin/suppliers/"+other.supplier+"/orders"+query, http.StatusOK); len(got.Items) != 0 {
		t.Fatalf("another supplier's Tapin review leaked into the filtered dossier: %+v", got)
	}
}
