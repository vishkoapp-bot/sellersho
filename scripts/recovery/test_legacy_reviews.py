"""Requires a disposable localhost PostgreSQL 16 cluster owned by recover."""
import concurrent.futures
import json
import os
import subprocess
import tempfile
import unittest
import uuid

from legacy_reviews import execute, SQL

BASE = [os.environ.get("RECOVERY_PSQL", "psql"), "-h", "127.0.0.1", "-p",
        os.environ.get("RECOVERY_PORT", "58641"), "-U", "recover"]
PHONES = ("09000000001", "09000000002")
FIXTURE = """
CREATE TABLE users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), mobile text UNIQUE, is_active boolean);
INSERT INTO users(mobile, is_active) VALUES ('09000000001',true),('09000000002',true),
 ('09000000003',true),('09000000004',true),('09000000005',false);
CREATE TABLE user_capabilities(user_id uuid REFERENCES users, capability text, status text);
INSERT INTO user_capabilities SELECT id,case when mobile='09000000004' then 'admin' else 'super_admin' end,
 'active' FROM users;
CREATE TABLE suppliers(id text PRIMARY KEY, owner_user_id uuid REFERENCES users,
 approval_status text, created_at timestamptz DEFAULT '2026-01-01');
INSERT INTO suppliers(id,owner_user_id,approval_status) SELECT 'supplier',id,'approved' FROM users WHERE mobile='09000000003';
CREATE TABLE products(id text PRIMARY KEY, title text, supplier_id text REFERENCES suppliers);
INSERT INTO products SELECT i,'item'||i,'supplier' FROM generate_series(1,3)i;
CREATE TABLE product_addons(id varchar(50) PRIMARY KEY, owner_supplier_id text REFERENCES suppliers,
 owner_type text, approval_status text, is_active boolean, title text, description text, kind text, price_mode text,
 price_value double precision, cap_toman bigint,sort_order int,linked_product_id text, rejection_reason text,
 created_at timestamptz,updated_at timestamptz);
INSERT INTO product_addons VALUES('addon-real','supplier','supplier','pending',true,'کالای مکمل','شرح','physical',
 'fixed',2800,0,1,null,null,'2026-12-26','2026-12-26');
CREATE TABLE pending_approvals(id varchar(50) PRIMARY KEY,entity_type varchar(30),target_id varchar(50),
 title varchar(200),requested_data jsonb,requested_by text,status text,rejection_reason text,created_at timestamptz, reviewed_at timestamptz);
INSERT INTO pending_approvals SELECT 'prop-'||i,'proposed_product','prop-'||i,'item'||i,
 jsonb_build_object('supplierId',s,'supplier_id',s),s,CASE WHEN i=24 THEN 'approved' ELSE 'pending' END,
 null,CASE WHEN i=25 THEN '2027-01-01' ELSE '2026-10-20' END::timestamptz,null
 FROM generate_series(1,25)i CROSS JOIN LATERAL (SELECT CASE WHEN i=16 THEN 'missing' ELSE 'supplier' END s) q;
CREATE TABLE product_addon_attachments(addon_id text);
CREATE TABLE store_product_addons(addon_id text);
CREATE TABLE proposal_review_history(proposal_id text,action text);
CREATE TABLE proposal_field_reviews(proposal_id text);
CREATE TABLE product_draft_sku_reservations(proposal_id text);
CREATE TABLE audit_logs(id varchar(50) PRIMARY KEY, operator text, action text,category text,details text);
CREATE TABLE notification_outbox(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 recipient_user_id uuid REFERENCES users, kind text, title varchar(200), body text, payload jsonb,
 status text DEFAULT 'pending',read_at timestamptz,sent_at timestamptz);
INSERT INTO notification_outbox(recipient_user_id,kind,title,payload,status)
 SELECT id,'approval_requested','item'||i,jsonb_build_object('approval_id','prop-'||i),
 CASE WHEN i%2=0 THEN 'read' ELSE 'pending' END FROM users CROSS JOIN generate_series(17,23)i
 WHERE mobile IN ('09000000001','09000000002');
"""


def query(command, sql):
    return subprocess.run(command + ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-f", "-"],
                          input=sql.encode(), stdout=subprocess.PIPE, check=True).stdout.decode().strip()


class TestRecovery(unittest.TestCase):
    def setUp(self):
        name = "sellersho_test_legacy_" + uuid.uuid4().hex
        root = BASE + ["-d", "postgres"]
        self.assertEqual(query(root, "SELECT current_user,inet_server_addr();"), "recover|127.0.0.1")
        query(root, "CREATE DATABASE " + name + ";")
        self.addCleanup(query, root, "DROP DATABASE " + name + ";")
        self.db = BASE + ["-d", name]
        self.dsn = f"postgres://recover@127.0.0.1:{BASE[4]}/{name}?sslmode=disable"
        self.q(FIXTURE)
        self.initial = self.state()
        plan = self.run_batch()[0]
        self.assertTrue(plan.startswith("plan|1|2|16|1|3|34|"), plan)
        self.key = plan.split("|")[-1]
        self.assertEqual(self.initial, self.state())

    def q(self, sql):
        return query(self.db, sql)

    def state(self):
        return self.q("SELECT " + ",".join(
            f"(SELECT md5(jsonb_agg(to_jsonb(t) ORDER BY id)::text) FROM {table} t)"
            for table in ("notification_outbox", "pending_approvals", "product_addons")) + ";")

    def run_batch(self, mode="plan"):
        return execute(self.db, SQL.read_text(encoding="utf-8"), PHONES, mode,
                       "" if mode == "plan" else self.key)

    def test_recovery_roundtrip(self):
        self.assertEqual(self.run_batch("apply")[-1], "applied")
        self.assertEqual(self.q("""SELECT count(*),count(distinct (recipient_user_id,payload->>'approval_id')),
          count(*) FILTER(WHERE payload->>'panel'='admin'),count(*) FILTER(WHERE title LIKE 'هشدار مالکیت%'),
          count(*) FILTER(WHERE title LIKE 'کالای هم‌نام%'),count(*) FILTER(WHERE u.mobile NOT IN ('09000000001','09000000002'))
          FROM notification_outbox n JOIN users u ON u.id=n.recipient_user_id;"""), "48|48|34|2|6|0")
        self.assertEqual(self.q("""SELECT count(*) FROM notification_outbox n LEFT JOIN pending_approvals a
          ON n.payload->>'approval_id'=a.id WHERE a.id IS NULL OR a.status<>'pending' OR a.id='prop-25';"""), "0")
        self.assertEqual(self.q("""SELECT a.requested_by,a.status,p.is_active,a.created_at=p.created_at,
          a.requested_data='{"title":"کالای مکمل","description":"شرح","kind":"physical","priceMode":"fixed",
          "priceValue":2800,"capToman":0,"sortOrder":1,"linkedProductId":null}'::jsonb FROM pending_approvals a
          JOIN product_addons p ON p.id=a.target_id;"""), "supplier|pending|f|t|t")
        self.assertEqual(self.q("SELECT requested_by FROM pending_approvals WHERE id='prop-16';"), "missing")
        after = self.state()
        self.assertEqual(self.run_batch("apply"), ["already_recorded"])
        self.assertEqual(after, self.state())
        self.assertEqual(self.run_batch("undo"), ["undone"])
        self.assertEqual(self.state(), self.initial)
        self.assertEqual(self.run_batch("undo"), ["already_undone"])
        self.assertEqual(self.run_batch("apply"), ["already_recorded"])
        self.assertEqual(self.state(), self.initial)

    def test_partial_failure(self):
        self.q("ALTER TABLE notification_outbox ADD CHECK (NOT payload ? 'recovery_batch');")
        with self.assertRaises(RuntimeError):
            self.run_batch("apply")
        self.assertEqual(self.state(), self.initial)
        self.assertEqual(self.q("SELECT count(*) FROM audit_logs;"), "0")

    def test_refuse_stale_snapshot(self):
        for change in ("UPDATE pending_approvals SET title='changed' WHERE id='prop-1';",
                       "UPDATE pending_approvals SET status='rejected' WHERE id='prop-5';",
                       "UPDATE users SET is_active=false WHERE mobile='09000000002';"):
            self.q(change)
            snapshot = self.state()
            with self.assertRaisesRegex(RuntimeError, "unexpected scope"):
                self.run_batch("apply")
            self.assertEqual(snapshot, self.state())

    def test_existing_read_legacy_notice(self):
        self.q("""INSERT INTO notification_outbox(recipient_user_id,kind,title,status,payload)
             SELECT id,'approval_requested','old','read','{"proposal_id":"prop-2"}' FROM users WHERE mobile='09000000002';""")
        self.assertIn("|33|", self.run_batch()[0])
        with self.assertRaisesRegex(RuntimeError, "unexpected scope"):
            self.run_batch("apply")

    def test_no_reopen_closed_addon(self):
        self.q("""INSERT INTO pending_approvals(id,entity_type,target_id,status) VALUES('old','product_addon','addon-real','rejected');""")
        self.assertTrue(self.run_batch()[0].startswith("plan|0|"))
        with self.assertRaisesRegex(RuntimeError, "unexpected scope"):
            self.run_batch("apply")

    def test_undo_after_read(self):
        self.run_batch("apply")
        self.q("UPDATE notification_outbox SET status='read' WHERE payload->>'approval_id'='prop-5';")
        with self.assertRaisesRegex(RuntimeError, "consumed"):
            self.run_batch("undo")

    def test_undo_after_decision(self):
        self.run_batch("apply")
        self.q("UPDATE pending_approvals SET status='approved' WHERE entity_type='product_addon';")
        with self.assertRaisesRegex(RuntimeError, "consumed"):
            self.run_batch("undo")

    def decision(self, status):
        self.run_batch("apply")
        self.q("CREATE TABLE sellersho_test_guard AS SELECT true singleton,current_database() database_name;")
        backend = SQL.resolve().parents[2] / "backend"
        source = SQL.resolve().with_name("legacy_decision_test.go")
        target = backend / "cmd/server" / source.name
        with tempfile.TemporaryDirectory() as temp:
            overlay = os.path.join(temp, "overlay.json")
            with open(overlay, "w", encoding="utf8") as file:
                json.dump({"Replace": {str(target): str(source)}}, file)
            subprocess.run(["go", "test", "-overlay", overlay, "-count=1", "./cmd/server",
                            "-run", "^TestLegacyAddonDecision$", "-v"], cwd=backend, check=True,
                           env=dict(os.environ, SELLERSHO_TEST_DATABASE_URL=self.dsn, RECOVERY_DECISION=status))

    def test_handler_accept(self):
        self.decision("approved")

    def test_handler_reject(self):
        self.decision("rejected")

    def test_two_operators(self):
        def attempt(_):
            try:
                return self.run_batch("apply")[-1]
            except RuntimeError as exc:
                if "another recovery is running" not in str(exc):
                    raise
                return "busy"
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(attempt, range(2)))
        self.assertEqual(results.count("applied"), 1)
        self.assertEqual(self.q("SELECT count(*) FROM notification_outbox;"), "48")
        self.assertEqual(self.q("SELECT count(*) FROM pending_approvals WHERE entity_type='product_addon';"), "1")


if __name__ == "__main__":
    unittest.main(verbosity=2)
