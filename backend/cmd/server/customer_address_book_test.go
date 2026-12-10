package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

func addressBookRequest(db *sql.DB, userID, method, id, body string) *httptest.ResponseRecorder {
	ctx := context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: userID, Role: "customer"})
	r := httptest.NewRequest(method, "/api/v1/customer/addresses", strings.NewReader(body)).WithContext(ctx)
	w := httptest.NewRecorder()
	if id == "" {
		handleT01Addresses(w, r, db)
	} else {
		handleT01AddressByID(w, r, db, id)
	}
	return w
}

func addressBookList(t *testing.T, db *sql.DB, userID string) []t01Address {
	t.Helper()
	w := addressBookRequest(db, userID, http.MethodGet, "", "")
	var result struct{ Addresses []t01Address }
	if err := json.Unmarshal(w.Body.Bytes(), &result); w.Code != http.StatusOK || err != nil {
		t.Fatalf("list addresses: HTTP %d (%v)", w.Code, err)
	}
	return result.Addresses
}

func addressBookCreatePayload(detail string, isDefault bool) string {
	return fmt.Sprintf(`{"receiverFullName":"مشتری تست","receiverPhone":"09120000000","provinceName":"تهران","cityName":"تهران","postalCode":"1234567890","addressDetail":%q,"isDefault":%t}`, detail, isDefault)
}

func TestCustomerAddressBookConcurrentDefaults(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	userID := uuid.NewString()
	if _, err := db.Exec(`INSERT INTO users (id, mobile, full_name) VALUES ($1, '09000127485', 'address test')`, userID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := db.Exec(`DELETE FROM user_addresses WHERE user_id = $1`, userID); err != nil {
			t.Error(err)
		}
		if _, err := db.Exec(`DELETE FROM users WHERE id = $1`, userID); err != nil {
			t.Error(err)
		}
	})
	// Give simultaneous first inserts time to reach the unique default index.
	if _, err := db.Exec(fmt.Sprintf(`
		CREATE FUNCTION address_test_wait_for_concurrent_insert() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN PERFORM pg_sleep(0.25); RETURN NEW; END $$;
		CREATE TRIGGER address_test_concurrent_insert BEFORE INSERT ON user_addresses
		FOR EACH ROW WHEN (NEW.user_id = '%s'::uuid) EXECUTE FUNCTION address_test_wait_for_concurrent_insert();`, userID)); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := db.Exec(`DROP TRIGGER address_test_concurrent_insert ON user_addresses; DROP FUNCTION address_test_wait_for_concurrent_insert()`); err != nil {
			t.Error(err)
		}
	})
	const requests = 6
	start := make(chan struct{})
	responses := make(chan *httptest.ResponseRecorder, requests)
	for i := 0; i < requests; i++ {
		go func(i int) {
			<-start
			responses <- addressBookRequest(db, userID, http.MethodPost, "", addressBookCreatePayload(fmt.Sprintf("نشانی %d", i), true))
		}(i)
	}
	close(start)
	for i := 0; i < requests; i++ {
		if w := <-responses; w.Code != http.StatusCreated {
			t.Errorf("create default address: HTTP %d", w.Code)
		}
	}
	addresses := addressBookList(t, db, userID)
	if len(addresses) != requests || !addresses[0].IsDefault {
		t.Fatalf("address count = %d, want %d with one default", len(addresses), requests)
	}
	for _, address := range addresses[1:] {
		if address.IsDefault {
			t.Fatal("multiple default addresses")
		}
	}
	w := addressBookRequest(db, userID, http.MethodDelete, addresses[0].ID, "")
	if w.Code != http.StatusOK {
		t.Fatalf("delete default: HTTP %d", w.Code)
	}
	remaining := addressBookList(t, db, userID)
	if len(remaining) != requests-1 || remaining[0].ID != addresses[1].ID || !remaining[0].IsDefault {
		t.Fatal("deleting the default did not promote the oldest remaining address")
	}
	deleted := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		deleted <- addressBookRequest(db, userID, http.MethodDelete, remaining[0].ID, "")
	}()
	created := addressBookRequest(db, userID, http.MethodPost, "", addressBookCreatePayload("نشانی جدید", true))
	if w := <-deleted; w.Code != http.StatusOK || created.Code != http.StatusCreated {
		t.Fatalf("concurrent delete and create: HTTP %d and %d", w.Code, created.Code)
	}
	final := addressBookList(t, db, userID)
	if len(final) != requests-1 || final[0].AddressDetail != "نشانی جدید" || !final[0].IsDefault {
		t.Fatal("concurrent delete and create did not keep the new default")
	}
}

func TestCustomerAddressBookSavesTypedCheckoutAddressOnce(t *testing.T) {
	rp := checkoutHTTPFixture(t)
	if _, err := rp.db.Exec(`DELETE FROM user_addresses WHERE user_id = $1`, gap13UserID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := rp.db.Exec(`DELETE FROM user_addresses WHERE user_id = $1`, gap13UserID); err != nil {
			t.Error(err)
		}
	})
	orderBody := func(key string) string {
		return strings.TrimSuffix(checkoutBody(t, rp, key), "}") + `,"saveAddress":true}`
	}
	first := orderBody("save-new-address")
	gap13OrderID(t, gap13CreateOrder(t, rp, first))
	addresses := addressBookList(t, rp.db, gap13UserID)
	if len(addresses) != 1 || !addresses[0].IsDefault || addresses[0].AddressDetail != "خیابان تست ۱" {
		t.Fatalf("checkout should save one usable default address; got %d addresses", len(addresses))
	}
	if w := gap13CreateOrder(t, rp, first); w.Code != http.StatusOK {
		t.Fatalf("replay checkout: HTTP %d", w.Code)
	}
	reuse := strings.TrimSuffix(orderBody("reuse-saved-address"), "}") + `,"addressId":"` + addresses[0].ID + `"}`
	gap13OrderID(t, gap13CreateOrder(t, rp, reuse))
	gap13OrderID(t, gap13CreateOrder(t, rp, orderBody("retype-saved-address")))
	if after := addressBookList(t, rp.db, gap13UserID); len(after) != 1 || after[0].ID != addresses[0].ID {
		t.Fatalf("checkout reused a destination but changed the address book; got %d addresses", len(after))
	}
}

func TestCustomerAddressBookPreservesOptInWhenCheckoutDisconnectsAfterCommit(t *testing.T) {
	rp := checkoutHTTPFixture(t)
	ownerID := uuid.NewString()
	if _, err := rp.db.Exec(`INSERT INTO users (id, mobile, full_name) VALUES ($1, '09000127486', 'fixture supplier')`, ownerID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := rp.db.Exec(`DELETE FROM users WHERE id = $1`, ownerID); err != nil {
			t.Error(err)
		}
		if _, err := rp.db.Exec(`DELETE FROM user_addresses WHERE user_id = $1`, gap13UserID); err != nil {
			t.Error(err)
		}
	})
	if _, err := rp.db.Exec(`UPDATE suppliers SET owner_user_id = $1 WHERE id = 'sup-both'`, ownerID); err != nil {
		t.Fatal(err)
	}
	if _, err := rp.db.Exec(`UPDATE supplier_shipping_methods SET owner_user_id = $1 WHERE owner_user_id = 'owner-both'`, ownerID); err != nil {
		t.Fatal(err)
	}
	const key = "save-address-after-disconnect"
	body := strings.TrimSuffix(checkoutBody(t, rp, key), "}") + `,"saveAddress":true}`
	observation, stop := context.WithTimeout(context.Background(), 10*time.Second)
	defer stop()
	lock, err := rp.db.BeginTx(observation, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer lock.Rollback()
	// Pause the post-commit notification so the client can disconnect before
	// the handler reaches the address write.
	if _, err = lock.ExecContext(observation, `LOCK TABLE notification_outbox IN ACCESS EXCLUSIVE MODE`); err != nil {
		t.Fatal(err)
	}
	claims := &auth.UserClaims{UserID: gap13UserID, Mobile: "09120000000", Role: "customer"}
	ctx, disconnect := context.WithCancel(context.WithValue(observation, userClaimsKey, claims))
	defer disconnect()
	request := httptest.NewRequest(http.MethodPost, "/api/v1/orders", strings.NewReader(body)).WithContext(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		handleCreateOrder(httptest.NewRecorder(), request, ctx, rp.orderRepo, rp.catalogRepo, rp.storeRepo, rp.shipmentRepo, rp.pricingRepo, rp.supplierRepo, rp.db)
	}()
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	var orderID, code string
	for {
		err := rp.db.QueryRowContext(observation, `SELECT id, tracking_code FROM orders WHERE customer_user_id = $1 AND idempotency_key = $2`, gap13UserID, key).Scan(&orderID, &code)
		if err == nil {
			break
		}
		if err != sql.ErrNoRows {
			t.Fatal(err)
		}
		select {
		case <-observation.Done():
			t.Fatal("checkout did not commit while the notification was paused")
		case <-ticker.C:
		}
	}
	disconnect()
	select {
	case <-done:
	case <-observation.Done():
		t.Fatal("checkout did not finish after the client disconnected")
	}
	if err := lock.Rollback(); err != nil {
		t.Fatal(err)
	}
	if w := checkoutRecover(rp, gap13UserID, key, http.MethodGet); w.Code != http.StatusOK || !strings.Contains(w.Body.String(), orderID) {
		t.Fatalf("committed order not recovered: HTTP %d", w.Code)
	}
	if addresses := addressBookList(t, rp.db, gap13UserID); len(addresses) != 1 || addresses[0].AddressDetail != "خیابان تست ۱" {
		t.Errorf("committed checkout lost the opted-in address; got %d addresses", len(addresses))
	}
	var storeID string
	if err := rp.db.QueryRow(`SELECT store_id FROM orders WHERE id = $1`, orderID).Scan(&storeID); err != nil {
		t.Fatal(err)
	}
	tracking, err := rp.orderRepo.GetPublicOrderTracking(observation, storeID, code)
	if err != nil || tracking.Status != "pending" {
		t.Errorf("public status for the unpaid order = %q, err=%v", tracking.Status, err)
	}
}
