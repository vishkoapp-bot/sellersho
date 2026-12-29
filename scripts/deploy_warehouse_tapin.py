"""Single reviewed nullable-column expansion for warehouse Tapin accounts."""
from functools import partial
import subprocess

import deploy_store_link as shared

BASE = '553b13f7c741c978bd8ef51820e5f46c93585530'
PANEL = 'c673beddf94a1e92371c65a5cfcdc653d73ad46b'
TREE = '44d7189e87c86ea0f69bbbb4d370473c9d6c9125'
CONTRACT = '79390da2636adfe3e44a0341c63b3242b76860fa4217de292c66c56c2560a793'
NAME = '202612300001_supplier_warehouse_tapin.up.sql'
SHA = '960e3bdc2427adfd52f19612f8a0a531a20e27612c34075f103aee2fb5e062a5'
DELTA = {'backend/migrations/' + name for name in (
    NAME, NAME.replace('.up.', '.down.'), 'classification.json')}
digest = shared.digest
COLUMNS = """FROM pg_attribute WHERE attrelid='public.supplier_warehouses'::regclass
AND attnum > 0 AND NOT attisdropped AND attname IN ('tapin_shop_id','tapin_token_encrypted')"""
BEFORE = "SELECT NOT EXISTS (SELECT 1 " + COLUMNS + ")"
SCHEMA = """SELECT count(*) FROM pg_class
WHERE oid='public.supplier_warehouses'::regclass AND relkind='r'
AND (SELECT count(*) """ + COLUMNS + """
     AND atttypid='text'::regtype AND NOT attnotnull AND NOT atthasdef
     AND attgenerated='' AND attidentity='')=2"""
check_history = partial(shared.check_history, NAME=NAME, SHA=SHA, SCHEMA=SCHEMA, precondition=BEFORE)
expand = partial(shared.expand, NAME=NAME, SHA=SHA, check_history=check_history)


def check_release(repo, requested, active, commit, guarded, pending, contract, floor):
    if (requested != PANEL or commit != PANEL or active != BASE or contract != CONTRACT
            or guarded != DELTA or pending not in ([NAME], [])):
        raise RuntimeError('Unexpected warehouse Tapin release pair, contract or migration set')
    git = ['git', '-C', str(repo)]
    if subprocess.check_output(git + ['rev-parse', PANEL + ':backend/migrations'], text=True).strip() != TREE:
        raise RuntimeError('Unreviewed migration tree')
    for older, newer in [(floor, BASE), (BASE, PANEL)]:
        subprocess.run(git + ['merge-base', '--is-ancestor', older, newer], check=True)
