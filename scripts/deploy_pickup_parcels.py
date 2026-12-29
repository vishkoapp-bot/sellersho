"""Pinned pickup rollout. No legacy split or return to old writers during cutover."""
from functools import partial
import subprocess

import deploy_store_link as shared

BASE = 'c673beddf94a1e92371c65a5cfcdc653d73ad46b'
PANEL = 'cde038e2f5deb0f24b24c0c7e1c3c4b58708cb66'
FLOOR = '182455a562aa1d3f3eb719cdc5b4068721bc8b27'
TREE = '6cdb3c76bec9d1de759f06b5520b8b6cebce6630'
CONTRACT = '79390da2636adfe3e44a0341c63b3242b76860fa4217de292c66c56c2560a793'
NAME = '202612300002_supplier_pickup_parcels.up.sql'
SHA = '46eba65b0c837b57f8672fd4bb2495f143f805bf8ef0341a00131d763a3af5be'
DELTA = {'backend/migrations/' + name for name in (
    NAME, NAME.replace('.up.', '.down.'), 'classification.json')}
digest = shared.digest
# c673bed refuses new multi-pickup orders for a supplier. Reject any open
# legacy multi-pickup order before starting this no-backfill rollout.
SAFE = """NOT EXISTS (SELECT 1 FROM supplier_shipments s JOIN orders o ON o.id=s.order_id
 WHERE s.status IN ('pending','processing') AND o.status IN ('pending','processing')
 AND (SELECT count(DISTINCT x.supplier_warehouse_id) FROM order_item_origins x
      WHERE x.order_id=s.order_id AND x.supplier_id=s.supplier_id AND x.origin_type='supplier')>1)"""
COLUMNS = """FROM pg_attribute WHERE attrelid='public.supplier_shipments'::regclass
AND attnum>0 AND NOT attisdropped AND attname IN ('supplier_warehouse_id','shipping_fare','split_from_shipment_id')"""
BEFORE = "SELECT " + SAFE + " AND NOT EXISTS (SELECT 1 " + COLUMNS + ")"
SCHEMA = """SELECT count(*) FROM pg_index WHERE indexrelid=to_regclass('public.supplier_pickup_per_order')
 AND indrelid='public.supplier_shipments'::regclass AND indisunique AND indisvalid
 AND (SELECT count(*) """ + COLUMNS + """
 AND atttypid=CASE WHEN attname='shipping_fare' THEN 'bigint'::regtype ELSE 'text'::regtype END
 AND NOT attnotnull AND NOT atthasdef AND attgenerated='' AND attidentity='')=3"""
UNASSIGNED = """SELECT NOT EXISTS (SELECT 1 FROM supplier_shipments WHERE supplier_warehouse_id IS NOT NULL
 OR shipping_fare IS NOT NULL OR split_from_shipment_id IS NOT NULL) AND """ + SAFE
check_history = partial(shared.check_history, NAME=NAME, SHA=SHA, SCHEMA=SCHEMA, precondition=BEFORE)


def expand(run, backend, release, live, before, read, aliases, pending, scalar, backup_status):
    shared.expand(run, backend, release, live, before, read, aliases, pending, scalar,
                  backup_status, NAME=NAME, SHA=SHA, check_history=check_history)
    shared.require(scalar(UNASSIGNED) == 't', 'Existing parcel assignments require forward repair')


def check_release(repo, requested, active, commit, guarded, pending, contract, floor):
    if (requested != PANEL or commit != PANEL or active != BASE or contract != CONTRACT
            or floor != FLOOR or guarded != DELTA or pending not in ([NAME], [])):
        raise RuntimeError('Unexpected pickup parcel release pair, contract or migration set')
    git = ['git', '-C', str(repo)]
    if subprocess.check_output(git + ['rev-parse', PANEL + ':backend/migrations'], text=True).strip() != TREE:
        raise RuntimeError('Unreviewed migration tree')
    subprocess.run(git + ['merge-base', '--is-ancestor', BASE, FLOOR], check=True)
    subprocess.run(git + ['merge-base', '--is-ancestor', FLOOR, PANEL], check=True)
    # The combined revision extends the rehearsed pickup backend with seller UI only.
    subprocess.run(git + ['diff', '--quiet', FLOOR, PANEL, '--', 'backend'], check=True)
