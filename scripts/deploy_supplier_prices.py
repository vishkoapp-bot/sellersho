"""Add the two empty supplier price tables before a forward-only handoff."""
from functools import partial
import subprocess

import deploy_store_link as shared

BASE = 'ddc8cc342ae753eb1fbf340b0154b58bc8870294'
PANEL = '165080e14f50cf858aa7b5edf71115596ec1e959'
TREE = '8d129f3494800ab0733eb0950d47793279e7d79c'
BASE_CONTRACT = '53ee451f67a3f842bc3920074276da8de4bb8d2a2962014f9834148be4d56cf3'
CONTRACT = '8ae1ccec4ba4eda0a65fb5cc6743393978400f0c6468fdfabeae9051a12886d9'
NAME = '202701010001_supplier_price_windows.up.sql'
SHA = '2c05998072948d80e53d64ddaa85bb293239045cc24d531d240470be86bb3507'
DELTA = {'backend/migrations/' + name for name in (
    NAME, NAME.replace('.up.', '.down.'), 'classification.json')}
digest = shared.digest
BEFORE = """SELECT to_regclass('public.supplier_price_windows') IS NULL
 AND to_regclass('public.supplier_price_events') IS NULL
 AND to_regclass('public.supplier_price_events_id_seq') IS NULL"""
SCHEMA = """SELECT count(*) FROM pg_class WHERE oid='public.supplier_price_windows'::regclass
 AND relkind='r' AND (SELECT count(*) FROM pg_attribute WHERE attrelid=oid
 AND attnum>0 AND NOT attisdropped)=5
 AND (SELECT count(*) FROM pg_attribute WHERE attrelid='public.supplier_price_events'::regclass
 AND attnum>0 AND NOT attisdropped)=14
 AND EXISTS(SELECT FROM pg_constraint WHERE conrelid='public.supplier_price_windows'::regclass
 AND contype='p' AND conkey='{1}')
 AND EXISTS(SELECT FROM pg_index WHERE indrelid='public.supplier_price_events'::regclass
 AND indexrelid=to_regclass('public.supplier_price_events_window') AND indisvalid)
 AND EXISTS(SELECT FROM pg_index WHERE indrelid='public.supplier_price_events'::regclass
 AND indexrelid=to_regclass('public.supplier_price_events_request') AND indisvalid AND indisunique)"""
check_history = partial(shared.check_history, NAME=NAME, SHA=SHA, SCHEMA=SCHEMA, precondition=BEFORE)
expand = partial(shared.expand, NAME=NAME, SHA=SHA, check_history=check_history)


def check_release(repo, requested, active, commit, guarded, pending, contract, floor):
    if (requested != PANEL or commit != PANEL or active != BASE or contract != CONTRACT
            or guarded != DELTA or pending not in ([NAME], [])):
        raise RuntimeError('Unexpected supplier price release pair, contract or migration set')
    git = ['git', '-C', str(repo)]
    actual = subprocess.check_output(git + ['rev-parse', PANEL + '^', PANEL + ':backend/migrations'], text=True)
    if actual.splitlines() != [BASE, TREE]:
        raise RuntimeError('Unexpected parent or migration tree')
    subprocess.run(git + ['merge-base', '--is-ancestor', floor, BASE], check=True)
