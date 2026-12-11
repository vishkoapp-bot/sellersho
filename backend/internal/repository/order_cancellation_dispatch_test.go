package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"testing"

	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

func openCancellationDB(t *testing.T) *sql.DB {
	t.Helper()
	raw := os.Getenv("SELLERSHO_TEST_DATABASE_URL")
	base, err := testdb.Open(t, raw)
	if err != nil {
		t.Fatal(err)
	}
	schema := "inv01_" + uuid.NewString()[:8]
	if _, err = base.Exec(`CREATE SCHEMA ` + schema); err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema+",public")
	u.RawQuery = q.Encode()
	db, err := testdb.Open(t, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close(); base.Exec(`DROP SCHEMA ` + schema + ` CASCADE`); base.Close() })
	for _, ddl := range []string{
		`CREATE TABLE orders(id VARCHAR(50) PRIMARY KEY,order_number VARCHAR(30),customer_user_id uuid,status text DEFAULT 'processing'::character varying ,payment_status text DEFAULT 'pending'::character varying ,inventory_captured bool DEFAULT false ,shipped_at timestamptz,updated_at timestamptz DEFAULT now() ,fulfillment_method text DEFAULT 'warehouse'::character varying ,tracking_code VARCHAR(50),tracking_number text,carrier text,store_id text,discount_code text NOT NULL DEFAULT '',
			-- TEST-02: shape-compatible columns (shared-DB pollution repair)
			payable_amount BIGINT NOT NULL DEFAULT 0,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			box_size character varying(80),
			confirmed_at timestamp with time zone,
			coupon_discount_amount bigint,
			created_at timestamp with time zone NOT NULL DEFAULT now(),
			customer_address text,
			customer_city character varying(50),
			customer_full_name character varying(100),
			customer_phone character varying(20),
			customer_postal_code character varying(20),
			customer_province character varying(50),
			discount_amount bigint NOT NULL DEFAULT 0,
			dispute_reason text,
			disputed_at timestamp with time zone,
			dropshipper_profit bigint NOT NULL DEFAULT 0,
			gateway_amount bigint NOT NULL DEFAULT 0,
			idempotency_key text,
			packaging_height_mm integer,
			packaging_length_mm integer,
			packaging_width_mm integer,
			packed_at timestamp with time zone,
			payment_expires_at timestamp with time zone DEFAULT (now() + '00:15:00'::interval),
			payment_method character varying(20) NOT NULL DEFAULT 'cash'::character varying,
			platform_addon_amount bigint NOT NULL DEFAULT 0,
			platform_profit bigint NOT NULL DEFAULT 0,
			profit_released boolean DEFAULT false,
			profit_released_at timestamp with time zone,
			referral_commission bigint DEFAULT 0,
			referral_commission_released boolean DEFAULT false,
			referrer_seller_id character varying(50),
			return_window_ends_at timestamp with time zone,
			seller_discount_amount bigint NOT NULL DEFAULT 0,
			shipping_cost bigint NOT NULL DEFAULT 0,
			shipping_label text,
			shipping_quote_id text,
			store_name character varying(100),
			supplier_addon_amount bigint NOT NULL DEFAULT 0,
			total_amount bigint,
			wallet_amount bigint NOT NULL DEFAULT 0,
			weight_grams integer)`,
		`CREATE TABLE products(id VARCHAR(50) PRIMARY KEY,stock int DEFAULT 0 ,
			-- TEST-02: shape-compatible columns (shared-DB pollution repair)
			measurement_status VARCHAR(255) NOT NULL DEFAULT 'unverified',
			-- TEST-02: shape-compatible columns (shared-DB pollution repair)
			measurement_version INTEGER NOT NULL DEFAULT 0,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			attribute_schema jsonb,
			barcode character varying(64),
			base_price_override bigint,
			brand text NOT NULL DEFAULT ''::text,
			category_slug character varying(100),
			created_at timestamp with time zone NOT NULL DEFAULT now(),
			description text,
			fulfillment_method character varying(20) DEFAULT 'warehouse'::character varying,
			height_mm integer,
			image_url text,
			implicit_agreement boolean NOT NULL DEFAULT false,
			implicit_agreement_until timestamp with time zone,
			is_active boolean NOT NULL DEFAULT true,
			is_featured boolean DEFAULT false,
			is_original boolean NOT NULL DEFAULT true,
			is_special_deal boolean DEFAULT false,
			length_mm integer,
			markup_type character varying(10),
			markup_value numeric(10,2),
			measurement_revision_id text,
			measurement_source character varying(20),
			origin_supplier_warehouse_id text,
			original_price bigint,
			packaging_height_mm integer,
			packaging_length_mm integer,
			packaging_width_mm integer,
			platform_margin bigint,
			preparation_days integer DEFAULT 1,
			product_type text NOT NULL DEFAULT 'legacy'::text,
			rating numeric(3,2) NOT NULL DEFAULT 0,
			reviews_count integer NOT NULL DEFAULT 0,
			schema_version integer NOT NULL DEFAULT 0,
			shipping_class text NOT NULL DEFAULT 'standard'::text,
			slug character varying(255),
			specs jsonb DEFAULT '{}'::jsonb,
			spn character varying(20),
			spn_number bigint,
			supplier_base_cost bigint,
			supplier_id character varying(50),
			supplier_warranty character varying(100),
			supply_option character varying(20) NOT NULL DEFAULT '1day'::character varying,
			tax_class text NOT NULL DEFAULT 'standard'::text,
			title character varying(255),
			updated_at timestamp with time zone NOT NULL DEFAULT now(),
			warehouse_name character varying(100) DEFAULT 'انبار مرکزی تهران'::character varying,
			warranty_property_id character varying(60),
			weight_grams integer,
			width_mm integer)`,
		`CREATE TABLE order_items(id text  DEFAULT gen_random_uuid() PRIMARY KEY,order_id text,product_id text,quantity int DEFAULT 1 ,variant_id uuid,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			discount_amount bigint NOT NULL DEFAULT 0,
			final_unit_price bigint,
			platform_fee bigint,
			pricing_policy_version text NOT NULL DEFAULT 'legacy-unversioned'::text,
			product_title_snapshot text,
			seller_margin bigint,
			variant_name text,
			variant_spnc character varying(12),
			wholesale_cost bigint)`,
		`CREATE TABLE order_inventory_captures(order_item_id text PRIMARY KEY,order_id text,product_id text,variant_id uuid,quantity int,variant_quantity int DEFAULT 0 ,restored_quantity int DEFAULT 0 ,inventory_mode text,allocations jsonb DEFAULT '[]'::jsonb ,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			created_at timestamp with time zone NOT NULL DEFAULT now())`,
		`CREATE TABLE inventory_balances (LIKE public.inventory_balances INCLUDING ALL)`,
		`CREATE TABLE inventory_movements (LIKE public.inventory_movements INCLUDING ALL)`,
		`CREATE TRIGGER sync_fixture_stock AFTER INSERT OR UPDATE OR DELETE ON inventory_balances
			FOR EACH ROW EXECUTE FUNCTION public.sync_product_stock_projection()`,
		`CREATE TABLE supplier_shipments(id text PRIMARY KEY,order_id text,supplier_id text,status text DEFAULT 'pending'::character varying ,shipped_at timestamptz,delivered_at timestamptz,carrier text,tracking_number text,supplier_notes text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now() ,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			customer_name character varying(255),
			customer_phone character varying(20),
			packaging_height_mm integer,
			packaging_length_mm integer,
			packaging_width_mm integer,
			send_price bigint,
			shipping_address jsonb,
			tapin_box_id text,
			tapin_last_status text,
			tapin_register_attempted_at timestamp with time zone,
			tapin_registered_at timestamp with time zone,
			tapin_service text)`,
		`CREATE TABLE supplier_shipment_audit_logs(id text,shipment_id text,actor_user_id text,action text,timestamp timestamptz DEFAULT now() )`,
		`CREATE TABLE notification_outbox(recipient_user_id text,kind text,title text,body text,payload jsonb DEFAULT '{}'::jsonb ,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			created_at timestamp with time zone NOT NULL DEFAULT now(),
			id uuid NOT NULL DEFAULT gen_random_uuid(),
			read_at timestamp with time zone,
			sent_at timestamp with time zone,
			status character varying(20) NOT NULL DEFAULT 'pending'::character varying)`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS referrer_seller_id text`,
		`ALTER TABLE products ADD COLUMN IF NOT EXISTS supplier_id text DEFAULT '', ADD COLUMN IF NOT EXISTS fulfillment_method text DEFAULT 'warehouse'`,
		`CREATE TABLE order_item_origins(id text,order_item_id text,supplier_id text,origin_type text,warehouse_id text,leg_index int,quantity int,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			created_at timestamp with time zone NOT NULL DEFAULT now(),
			order_id character varying(255),
			origin_label text,
			supplier_warehouse_id text)`,
	} {
		if _, err := db.Exec(ddl); err != nil {
			t.Fatal(err)
		}
	}
	return db
}
func seedCancellation(t *testing.T, db *sql.DB, id, method string) {
	t.Helper()
	for _, q := range []string{
		`INSERT INTO orders(id,order_number,customer_user_id,status,payment_status,inventory_captured,shipped_at,updated_at,fulfillment_method,tracking_code,tracking_number,carrier,store_id) VALUES($1::varchar,LEFT($1::varchar,30),'00000000-0000-0000-0000-000000000001','packed','paid',true,NULL,now(),'` + method + `',NULL,NULL,NULL,NULL)`,
		`INSERT INTO products(id,stock) VALUES($1,7)`,
		`INSERT INTO order_items VALUES($1,$1,$1,3,NULL)`,
		`INSERT INTO inventory_balances(id,product_id,owner_type,location_type,location_key,status,quantity,reconciled)
			VALUES($1,$1,'supplier','warehouse','warehouse:legacy_migration','sellable',7,TRUE)`,
		`INSERT INTO order_inventory_captures VALUES($1,$1,$1,NULL,3,0,0,'legacy',
			jsonb_build_array(jsonb_build_object('balanceId',$1::text,'quantity',3)))`,
	} {
		if _, err := db.Exec(q, id); err != nil {
			t.Fatal(err)
		}
	}
}
func TestAuditOrderPartiallyShippedCannotRestoreShippedStock(t *testing.T) {
	db := openCancellationDB(t)
	r := NewOrderRepository(db)
	for _, admin := range []bool{false, true} {
		for _, method := range []string{"supplier_direct", "mixed", "warehouse"} {
			id := fmt.Sprintf("%v-%s", admin, method)
			seedCancellation(t, db, id, method)
			if method == "warehouse" {
				_, _ = db.Exec(`UPDATE orders SET shipped_at=now() WHERE id=$1`, id)
			} else {
				_, err := db.Exec(`INSERT INTO supplier_shipments(id,order_id,supplier_id,status,shipped_at) VALUES($1,$1,'s1','failed',now()),($1||'-2',$1,'s2','pending',NULL)`, id)
				if err != nil {
					t.Fatal(err)
				}
			}
			err := r.CancelOrder(context.Background(), id, "00000000-0000-0000-0000-000000000001", admin)
			if err == nil {
				t.Errorf("%s: partially dispatched cancellation succeeded", id)
			}
			var stock int
			db.QueryRow(`SELECT stock FROM products WHERE id=$1`, id).Scan(&stock)
			if stock != 7 {
				t.Errorf("%s stock=%d want7", id, stock)
			}
		}
	}
}

func TestCancellationDispatchRaces(t *testing.T) {
	db := openCancellationDB(t)
	if _, err := db.Exec(`INSERT INTO suppliers(id,name) VALUES('s1','Cancellation fixture supplier') ON CONFLICT(id) DO NOTHING`); err != nil {
		t.Fatal(err)
	}
	// Warehouse storage rows are deliberately present; dispatch exercises the
	// actual storage decrement as well as the shared order guard.
	for _, ddl := range []string{
		`CREATE TABLE warehouse_storage_positions(id text PRIMARY KEY,product_id text,supplier_id text,warehouse_id text,qty int,stocked_at timestamptz,closed_at timestamptz,updated_at timestamptz DEFAULT now() ,
			-- TEST-02 round 4: full demanded set (shared-DB pollution repair)
			created_at timestamp with time zone NOT NULL DEFAULT now(),
			goods_class character varying(20) NOT NULL DEFAULT 'normal'::character varying,
			inbound_id text,
			last_assessed_date date,
			last_fee_date date,
			original_stocked_at timestamp with time zone,
			total_fee_charged_toman bigint NOT NULL DEFAULT 0)`,
	} {
		if _, err := db.Exec(ddl); err != nil {
			t.Fatal(err)
		}
	}
	for _, method := range []string{"mixed", "warehouse"} {
		t.Run(method, func(t *testing.T) {
			seedPosition := func(id string) {
				t.Helper()
				for _, query := range []string{
					`INSERT INTO order_item_origins VALUES($1,$1,'s1','warehouse','wh',0,3)`,
					`INSERT INTO warehouse_storage_positions VALUES($1,$1,'s1','wh',3,now(),NULL,now())`,
				} {
					if _, err := db.Exec(query, id); err != nil {
						t.Fatal(err)
					}
				}
			}
			// Prove dispatch can win in this fixture before testing contention.
			// Otherwise a broken dispatch fixture could let cancellation win
			// every iteration and falsely satisfy the exactly-one-winner check.
			control := uuid.NewString()
			seedCancellation(t, db, control, method)
			if method == "warehouse" {
				seedPosition(control)
				if err := NewWarehouseRepository(db).ShipOrder(context.Background(), control, "post", control); err != nil {
					t.Fatal("warehouse dispatch control", err)
				}
			} else {
				if _, err := db.Exec(`INSERT INTO supplier_shipments(id,order_id,supplier_id,status) VALUES($1,$1,'s1','pending')`, control); err != nil {
					t.Fatal(err)
				}
				if err := NewSupplierShipmentRepository(db).SubmitShipping(context.Background(), "s1", control, "post", control, "actor"); err != nil {
					t.Fatal("supplier dispatch control", err)
				}
			}
			if err := NewOrderRepository(db).CancelOrder(context.Background(), control, "", true); !errors.Is(err, ErrOrderPartiallyDispatched) {
				t.Fatalf("dispatched control cancellation=%v", err)
			}
			for i := 0; i < 100; i++ {
				// The shared fixture uses this as the order-item ID as well.
				// Unit provenance stores order-item IDs as UUIDs.
				id := uuid.NewString()
				seedCancellation(t, db, id, method)
				if method == "warehouse" {
					seedPosition(id)
				}
				if _, err := db.Exec(`INSERT INTO supplier_shipments(id,order_id,supplier_id,status) VALUES($1,$1,'s1','pending')`, id); err != nil {
					t.Fatal(err)
				}
				if method == "warehouse" {
					if _, err := db.Exec(`UPDATE supplier_shipments SET status='shipped',shipped_at=now() WHERE id=$1`, id); err != nil {
						t.Fatal(err)
					} /* warehouse-only has no direct leg */
					if _, err := db.Exec(`DELETE FROM supplier_shipments WHERE id=$1`, id); err != nil {
						t.Fatal(err)
					}
				}
				start := make(chan struct{})
				results := make(chan error, 2)
				go func() {
					<-start
					results <- NewOrderRepository(db).CancelOrder(context.Background(), id, "00000000-0000-0000-0000-000000000001", i%2 == 0)
				}()
				go func() {
					<-start
					if method == "mixed" {
						results <- NewSupplierShipmentRepository(db).SubmitShipping(context.Background(), "s1", id, "post", id, "actor")
					} else {
						results <- NewWarehouseRepository(db).ShipOrder(context.Background(), id, "post", id)
					}
				}()
				close(start)
				a, b := <-results, <-results
				for _, err := range []error{a, b} {
					if err != nil && !errors.Is(err, ErrShipmentState) && !errors.Is(err, ErrOrderPartiallyDispatched) {
						t.Fatalf("unexpected race error: %v", err)
					}
				}
				if (a == nil) == (b == nil) {
					t.Fatalf("iteration %d expected exactly one winner: %v / %v", i, a, b)
				}
				var status string
				var stock int
				if err := db.QueryRow(`SELECT o.status,p.stock FROM orders o JOIN products p ON p.id=o.id WHERE o.id=$1`, id).Scan(&status, &stock); err != nil {
					t.Fatal(err)
				}
				if status == "cancelled" && stock != 10 {
					t.Fatalf("cancelled stock=%d", stock)
				}
				if method == "warehouse" {
					var qty int
					if err := db.QueryRow(`SELECT qty FROM warehouse_storage_positions WHERE id=$1`, id).Scan(&qty); err != nil {
						t.Fatal(err)
					}
					want := 0
					if status == "cancelled" {
						want = 3
					}
					if qty != want {
						t.Fatalf("position qty=%d want%d", qty, want)
					}
				}
				if status != "cancelled" && stock != 7 {
					t.Fatalf("dispatched status=%s stock=%d", status, stock)
				}
			}
		})
	}
}
func TestCancellationRestoreReplayAndPartialReturn(t *testing.T) {
	db := openCancellationDB(t)
	r := NewOrderRepository(db)
	seedCancellation(t, db, "replay", "warehouse")
	for i := 0; i < 2; i++ {
		if err := r.CancelOrder(context.Background(), "replay", "", true); err != nil {
			t.Fatal(err)
		}
	}
	var stock int
	if err := db.QueryRow(`SELECT stock FROM products WHERE id='replay'`).Scan(&stock); err != nil || stock != 10 {
		t.Fatalf("replay stock=%d err=%v", stock, err)
	}
	seedCancellation(t, db, "fully-returned", "warehouse")
	if _, err := db.Exec(`UPDATE order_inventory_captures SET restored_quantity=quantity WHERE order_id='fully-returned'; UPDATE products SET stock=10 WHERE id='fully-returned'`); err != nil {
		t.Fatal(err)
	}
	if err := r.CancelOrder(context.Background(), "fully-returned", "", true); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT stock FROM products WHERE id='fully-returned'`).Scan(&stock); err != nil || stock != 10 {
		t.Fatalf("fully returned double restore: %d %v", stock, err)
	}
	seedCancellation(t, db, "returned", "warehouse")
	if _, err := db.Exec(`UPDATE order_inventory_captures SET restored_quantity=1 WHERE order_id='returned'`); err != nil {
		t.Fatal(err)
	}
	if err := r.CancelOrder(context.Background(), "returned", "", true); err == nil {
		t.Fatal("partial returned cancellation should fail closed")
	}
	var status string
	if err := db.QueryRow(`SELECT o.status,p.stock FROM orders o JOIN products p ON p.id=o.id WHERE o.id='returned'`).Scan(&status, &stock); err != nil || status != "packed" || stock != 7 {
		t.Fatalf("partial return mutated status=%s stock=%d err=%v", status, stock, err)
	}
}

func TestCancellationClosesAllUnsentSupplierLegsInMixedOrder(t *testing.T) {
	db := openCancellationDB(t)
	r := NewOrderRepository(db)
	const orderID = "cancel-unsent-legs"
	seedCancellation(t, db, orderID, "mixed")
	if _, err := db.Exec(`
		INSERT INTO supplier_shipments(id,order_id,supplier_id,status,tracking_number,carrier,tapin_service,tapin_registered_at)
		VALUES
			('leg-pending',$1,'supplier-a','pending',NULL,NULL,NULL,NULL),
			('leg-processing',$1,'supplier-b','processing',NULL,NULL,NULL,NULL),
			('leg-ready',$1,'supplier-c','ready','TIPAX-READY','tapin-tipax','tipax',NOW()),
			('leg-stock-issue',$1,'supplier-d','stock_issue',NULL,NULL,NULL,NULL)`, orderID); err != nil {
		t.Fatal(err)
	}

	if err := r.CancelOrder(context.Background(), orderID, "", true); err != nil {
		t.Fatal(err)
	}
	var open int
	if err := db.QueryRow(`SELECT COUNT(*) FROM supplier_shipments WHERE order_id=$1 AND status <> 'cancelled'`, orderID).Scan(&open); err != nil {
		t.Fatal(err)
	}
	if open != 0 {
		t.Fatalf("unsent supplier legs still open after cancellation: %d", open)
	}
	var tracking, carrier, service string
	if err := db.QueryRow(`SELECT tracking_number,carrier,tapin_service FROM supplier_shipments WHERE id='leg-ready'`).Scan(&tracking, &carrier, &service); err != nil {
		t.Fatal(err)
	}
	if tracking != "TIPAX-READY" || carrier != "tapin-tipax" || service != "tipax" {
		t.Fatalf("cancellation erased ready-leg metadata: %q/%q/%q", tracking, carrier, service)
	}

	// A retry must remain idempotent and must not reopen or duplicate inventory.
	if err := r.CancelOrder(context.Background(), orderID, "", true); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM supplier_shipments WHERE order_id=$1 AND status <> 'cancelled'`, orderID).Scan(&open); err != nil {
		t.Fatal(err)
	}
	if open != 0 {
		t.Fatalf("unsent supplier legs reopened after cancellation retry: %d", open)
	}
	var stock int
	if err := db.QueryRow(`SELECT stock FROM products WHERE id=$1`, orderID).Scan(&stock); err != nil {
		t.Fatal(err)
	}
	if stock != 10 {
		t.Fatalf("cancellation retry restored stock more than once: %d", stock)
	}
}

func TestCancelledOrderRejectsAlternateDispatchWriters(t *testing.T) {
	db := openCancellationDB(t)
	seedCancellation(t, db, "alternates", "supplier_direct")
	if _, err := db.Exec(`INSERT INTO supplier_shipments(id,order_id,supplier_id,status,tracking_number) VALUES('leg','alternates','s','pending','track')`); err != nil {
		t.Fatal(err)
	}
	if err := NewOrderRepository(db).CancelOrder(context.Background(), "alternates", "", true); err != nil {
		t.Fatal(err)
	}
	shipments := NewSupplierShipmentRepository(db)
	for _, attempt := range []func() error{
		func() error { return shipments.MarkShipped(context.Background(), "leg", "post", "track", nil) },
		func() error {
			return shipments.MarkShippedForSupplier(context.Background(), "s", "leg", "post", "track", nil)
		},
		func() error {
			_, err := shipments.UpdateShipmentStatus(context.Background(), "track", "shipped")
			return err
		},
		func() error {
			return NewOrderRepository(db).UpdateOrderFulfillment(context.Background(), "alternates", "shipped", "track")
		},
	} {
		if err := attempt(); !errors.Is(err, ErrShipmentState) {
			t.Fatalf("alternate dispatch after cancellation: %v", err)
		}
	}
	var status string
	if err := db.QueryRow(`SELECT status FROM supplier_shipments WHERE id='leg'`).Scan(&status); err != nil || status != "cancelled" {
		t.Fatalf("shipment changed: %s %v", status, err)
	}
}

func TestCarrierFailurePreservesLegacyDispatchEvidence(t *testing.T) {
	// This case executes the current carrier writer, so use the real private
	// finance/carrier fixture and actual FIN005 guard DDL rather than extending
	// the older cancellation-only schema used by the unrelated inventory races.
	db := notifyWritersTestDB(t)
	customer, _, _, _, _, _, supplier, _ := seedNotifyOrderWorld(t, db)
	seedNotifyOrder(t, db, "legacy-failure", "LEGACY-FAILURE", customer, "packed", "paid")
	if _, err := db.Exec(`UPDATE orders SET fulfillment_method='mixed',inventory_captured=TRUE WHERE id='legacy-failure'`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO supplier_shipments(id,order_id,supplier_id,status,tracking_number) VALUES('leg','legacy-failure',$1,'shipped','track')`, supplier); err != nil {
		t.Fatal(err)
	}
	installFIN005PrivateFixture(t, db)
	if _, err := NewSupplierShipmentRepository(db).UpdateShipmentStatus(context.Background(), "track", "failed"); err != nil {
		t.Fatal(err)
	}
	// The legacy row started without a timestamp. Its known dispatched status
	// must survive the accepted failure as retained custody evidence, even though
	// the current aggregate order now independently carries a failed-delivery hold.
	var retained bool
	if err := db.QueryRow(`SELECT s.status='failed' AND s.shipped_at IS NOT NULL AND o.status='delivery_disputed' AND o.disputed_at IS NOT NULL FROM supplier_shipments s JOIN orders o ON o.id=s.order_id WHERE s.id='leg'`).Scan(&retained); err != nil || !retained {
		t.Fatalf("carrier failure lost retained dispatch/hold evidence: %v %v", retained, err)
	}
	if err := NewOrderRepository(db).CancelOrder(context.Background(), "legacy-failure", "", true); !errors.Is(err, ErrOrderPartiallyDispatched) {
		t.Fatalf("failure erased custody evidence: %v", err)
	}
}
