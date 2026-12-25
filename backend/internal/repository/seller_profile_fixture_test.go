package repository

import (
	"database/sql"
	"testing"
)

// Only for the private, reduced schemas used by the registration/ledger
// fixtures. The API tests exercise the full migration and catalog instead.
func addPlanFixture(t *testing.T, db *sql.DB, returning bool) {
	t.Helper()
	if _, err := db.Exec(`
 CREATE TABLE store_products(store_id text,product_id text);
 CREATE TABLE store_domains(store_id text,status text);
 CREATE TABLE subscription_plans(id text primary key,name text,is_active bool default true,product_limit int,niche_limit int,max_stores int,allowed_custom_domains int,unlimited_products bool default false,sort_order int,billing_period text,price bigint);
 INSERT INTO subscription_plans(id,name,product_limit,niche_limit,max_stores,allowed_custom_domains,sort_order,billing_period,price)
 VALUES ('base','Free',100,4,1,0,0,'free',0),('bronze','Bronze',200,6,1,1,10,'month',199000),('silver','Silver',400,10,2,1,20,'month',499000),('platinum','Platinum',1,0,10,10,40,'year',14900000);
 CREATE TABLE seller_profiles(owner_user_id uuid primary key,plan_id text default 'base',expires_at timestamptz,
 trial_used boolean default false,trial_active boolean default false,billing_revision bigint default 0,
 niche_ids text[] default '{}',updated_at timestamptz default now());
 `); err != nil {
		t.Fatal(err)
	}
	if returning {
		if _, err := db.Exec(`INSERT INTO seller_profiles(owner_user_id,trial_used) VALUES('00000000-0000-4000-8000-000000000001',true)`); err != nil {
			t.Fatal(err)
		}
	}
}
func paidBronzeQuote() *SellerPlanQuote { return &SellerPlanQuote{ListedPrice: 199000, Amount: 199000} }
