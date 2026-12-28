"""Single reviewed constraint expansion for supplier product amendments."""
from functools import partial
import subprocess

import deploy_store_link as shared

BASE = 'a968b1cfa1768351c217c31a576ce7222f470d6a'
PANEL = '3aa797c4f72304199784309740b4b0f3dc16b14a'
TREE = '3bfbbe45a9932841b7207a220a7084a9e47fcba8'
CONTRACT = shared.CONTRACT
NAME = '202612290001_product_amendments.up.sql'
SHA = 'f8a750a3cb9d33be90ea033cb4df3055310286d9cd34ab85577eca77157823c1'
DELTA = {'backend/migrations/' + name for name in (
    NAME, NAME.replace('.up.', '.down.'), 'classification.json')}
digest = shared.digest
TYPES = ('store_name', 'store_slug', 'custom_domain', 'proposed_product', 'payout',
         'warranty_property', 'product_gallery_update', 'product_variant_create',
         'product_variant_create_bulk', 'product_addon')


def schema(types):
    values = ', '.join(f"('{value}'::character varying)::text" for value in types)
    # PostgreSQL may cast the array as a whole or its individual elements.
    array = ', '.join(f"'{value}'::character varying" for value in types)
    return f"""SELECT count(*) FROM pg_constraint
WHERE conrelid='public.pending_approvals'::regclass AND convalidated
AND conname='pending_approvals_entity_type_check' AND contype='c'
AND pg_get_constraintdef(oid) IN (
    $rule$CHECK (((entity_type)::text = ANY (ARRAY[{values}])))$rule$,
    $rule$CHECK (((entity_type)::text = ANY ((ARRAY[{array}])::text[])))$rule$)"""


BEFORE = 'SELECT (' + schema(TYPES) + ')=1'
SCHEMA = schema(TYPES + ('product_amendment',))
check_history = partial(shared.check_history, NAME=NAME, SHA=SHA, SCHEMA=SCHEMA, precondition=BEFORE)
expand = partial(shared.expand, NAME=NAME, SHA=SHA, check_history=check_history)


def check_release(repo, requested, active, commit, guarded, pending, contract, floor):
    if (requested != PANEL or commit != PANEL or active != BASE or contract != CONTRACT
            or guarded != DELTA or pending not in ([NAME], [])):
        raise RuntimeError('Unexpected product amendment release pair, contract or migration set')
    git = ['git', '-C', str(repo)]
    if subprocess.check_output(git + ['rev-parse', PANEL + ':backend/migrations'], text=True).strip() != TREE:
        raise RuntimeError('Unreviewed migration tree')
    for older, newer in [(floor, BASE), (BASE, PANEL)]:
        subprocess.run(git + ['merge-base', '--is-ancestor', older, newer], check=True)
