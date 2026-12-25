package main

import (
	"os"
	"strings"
	"testing"

	"github.com/drup/platform/internal/testdb"
	"github.com/google/uuid"
)

// Exercise the actual migration on legacy rows in a throwaway schema. Never
// change the public plan catalogue or the fixtures used by other packages.
func TestSellerProfileMigrationPreservesShopsAndEntitlements(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	up, err := os.ReadFile("../../migrations/202612180001_seller_profiles.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	down, err := os.ReadFile("../../migrations/202612180001_seller_profiles.down.sql")
	if err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	schema := "profile_migration_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	exec := func(q string) {
		t.Helper()
		if _, err := tx.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	exec("CREATE SCHEMA " + schema + ";SET LOCAL search_path TO " + schema)
	exec(`
  CREATE TABLE users(id uuid PRIMARY KEY, label text UNIQUE);
  CREATE TABLE stores(id varchar(50) PRIMARY KEY, owner_type text, owner_user_id uuid,
    active_plan_id text, plan_expires_at timestamptz, created_at timestamptz, panel_config jsonb);
  CREATE TABLE seller_service_purchases(store_id text,service_type text,amount bigint);
  CREATE TABLE subscription_plans (LIKE public.subscription_plans INCLUDING DEFAULTS INCLUDING INDEXES);
  ALTER TABLE subscription_plans DROP COLUMN billing_period, DROP COLUMN unlimited_products, DROP COLUMN niche_limit;
  INSERT INTO subscription_plans(id,name,duration_days)
   SELECT id,name,duration_days FROM public.subscription_plans WHERE billing_period='legacy';
  INSERT INTO users VALUES (gen_random_uuid(),'old'),(gen_random_uuid(),'vip'),(gen_random_uuid(),'trial'),
    (gen_random_uuid(),'expired'),(gen_random_uuid(),'central'),(gen_random_uuid(),'former');
  INSERT INTO stores
   SELECT s.sid, CASE WHEN label='central' THEN 'central' ELSE 'dropshipper' END,u.id,s.plan,s.expiry,s.created,s.cfg::jsonb
   FROM users u JOIN (VALUES
    ('old','a','standard',now()+interval '60 days',now()-interval '10 days','{"selectedNicheIds":["n3","n1","n3","n6"]}'),
    ('old','b','pro',now()+interval '5 days',now(),'{"selectedNicheIds":["n1","n4","n5"]}'),
    ('trial','c','trial',now()-interval '1 day',now(),'{"selectedNicheIds":["n2"]}'),
    ('vip','d','vip',null,now(),'{"selectedNicheIds":"bad-old-value"}'),
    ('expired','e','standard',now()-interval '1 day',now(),'{}'),
    ('central','f','vip',null,now(),'{}'),
    ('former','g','trial',null,now(),'{}')
   ) AS s(who,sid,plan,expiry,created,cfg) ON u.label=s.who;
  INSERT INTO seller_service_purchases VALUES('g','pro',1490000);
 `)
	exec(string(up))
	var ok bool
	if err := tx.QueryRow(`SELECT count(*)=5 AND bool_and(CASE u.label
    WHEN 'old' THEN plan_id='pro' AND trial_used AND expires_at=now()+interval '5 days' AND niche_ids=ARRAY['n3','n1','n6','n4','n5']
    WHEN 'vip' THEN plan_id='vip' AND expires_at IS NULL AND cardinality(niche_ids)=0 AND trial_used
    WHEN 'trial' THEN plan_id='base' AND expires_at IS NULL AND NOT trial_used AND niche_ids=ARRAY['n2']
    WHEN 'expired' THEN plan_id='base' AND expires_at IS NULL AND trial_used
    WHEN 'former' THEN plan_id='base' AND trial_used
    ELSE false END)
     AND (SELECT count(*)=1 AND sum(amount)=1490000 FROM seller_service_purchases)
     AND (SELECT count(*)=7 FROM stores)
  FROM seller_profiles JOIN users u ON u.id=owner_user_id`).Scan(&ok); err != nil || !ok {
		t.Fatalf("incorrect legacy entitlement migration: %v", err)
	}
	exec("UPDATE seller_profiles SET niche_ids=ARRAY['updated'] WHERE owner_user_id=(SELECT id FROM users WHERE label='old')")
	exec(string(up))
	if err := tx.QueryRow(`SELECT count(*)=1 FROM seller_profiles WHERE niche_ids=ARRAY['updated']`).Scan(&ok); err != nil || !ok {
		t.Fatalf("replayed migration reset preferences: %v", err)
	}
	if _, err := tx.Exec(string(down)); err == nil || !strings.Contains(err.Error(), "archive seller memberships") {
		t.Fatalf("unsafe downgrade was not blocked: %v", err)
	}
}
