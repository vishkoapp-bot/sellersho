"""One forward-only catalog handoff, with the old catalog writers drained."""
from functools import partial
import subprocess

import deploy_store_link as shared

BASE = '8615f87a5c359ee370e4b69f78b40ee765bc3c7c'
PANEL = 'c7bcf7475e10fd2ef04561f40aff8fe1755afe0f'
TREE = '6259a6f802e51eb2ee076535948cab2b672fa284'
BASE_CONTRACT = '79390da2636adfe3e44a0341c63b3242b76860fa4217de292c66c56c2560a793'
CONTRACT = '53ee451f67a3f842bc3920074276da8de4bb8d2a2962014f9834148be4d56cf3'
NAME = '202612310001_catalog_topics_brands.up.sql'
SHA = '19360fdeaeb790c0cc86b1d37b906e31600bef7bd7dfb88fd18888176428c1d6'
DELTA = {'backend/migrations/' + name for name in (
    NAME, 'classification.json', 'MIGRATION_CLASSIFICATION.md')}
digest = shared.digest
BEFORE = """SELECT to_regclass('public.supplier_brand_requests') IS NULL
 AND to_regclass('public.catalog_topic_history') IS NULL
 AND to_regclass('public.niche_category_roots') IS NULL
 AND to_regclass('public.catalog_topic_matches') IS NULL
 AND NOT EXISTS (SELECT FROM store_niche_overrides)
 AND NOT EXISTS (SELECT FROM store_margin_locks)
 AND NOT EXISTS (SELECT FROM seller_discount_campaigns)"""
SCHEMA = """SELECT count(*) FROM pg_trigger WHERE tgrelid='public.products'::regclass
 AND tgname='central_product_topic' AND tgenabled='O'
 AND to_regclass('public.catalog_topic_history') IS NOT NULL
 AND to_regclass('public.niche_category_roots') IS NOT NULL
 AND to_regclass('public.catalog_topic_matches') IS NOT NULL
 AND EXISTS (SELECT FROM pg_index WHERE indrelid='public.supplier_brand_requests'::regclass
   AND indexrelid=to_regclass('public.supplier_brands_reserved') AND indisvalid AND indisunique)
 AND EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.pending_approvals'::regclass
   AND conname='pending_approvals_entity_type_check' AND convalidated
   AND pg_get_constraintdef(oid) LIKE '%brand_request%')"""
# Compare each product to the complete set of nearest matches.
COVERAGE = """WITH expected AS MATERIALIZED (SELECT p.id,m.niche_id FROM products p
 LEFT JOIN catalog_topic_matches m ON m.slug=p.category_slug),
 actual AS (SELECT product_id,niche_id FROM product_niches)
 SELECT NOT EXISTS((TABLE expected EXCEPT TABLE actual) UNION ALL
 (TABLE actual EXCEPT TABLE expected))
 AND NOT EXISTS (SELECT FROM products p LEFT JOIN catalog_topic_history h ON h.product_id=p.id
 WHERE h.product_id IS NULL)"""
check_history = partial(shared.check_history, NAME=NAME, SHA=SHA, SCHEMA=SCHEMA, precondition=BEFORE)


def check_release(repo, requested, active, commit, guarded, pending, contract, floor):
    if (requested != PANEL or commit != PANEL or active != BASE or contract != CONTRACT
            or floor != PANEL or guarded != DELTA or pending != [NAME]):
        raise RuntimeError('Unexpected catalog release pair, contract, floor or migration')
    git = ['git', '-C', str(repo), 'rev-parse']
    actual = subprocess.check_output(git + [PANEL + '^', PANEL + ':backend/migrations'], text=True)
    if actual.splitlines() != [BASE, TREE]:
        raise RuntimeError('Unexpected parent or catalog migration tree')


def expand(run, backend, release, live, before, read, aliases, pending, scalar, backup_status):
    shared.expand(run, backend, release, live, before, read, aliases, pending, scalar,
                  backup_status, NAME=NAME, SHA=SHA, check_history=check_history)


def guard(config):
    """Only on the old spare. No persistent proxy change or request replay."""
    anchor = '    listen 80;'
    if config.count(anchor) != 1:
        raise RuntimeError('Unexpected bridge nginx listener')
    mapping = 'map $uri $product_redirect {'
    if config.count(mapping) != 1:
        raise RuntimeError('Unexpected bridge nginx map')
    return config.replace(mapping, """map "$request_method:$uri" $catalog_paused {
    default 0;
    ~*^(POST|PUT|PATCH|DELETE):/api/v1/(auth/supplier|supplier/(profile|products|catalog|brands)|admin/(product|approvals|categories|niches)) 1;
}
""" + mapping).replace(anchor, anchor + """
    error_page 418 = @catalog_pause;
    if ($catalog_paused) { return 418; }
    location @catalog_pause {
        default_type application/json;
        add_header Retry-After 120 always;
        add_header Cache-Control no-store always;
        return 503 '{"error":"در حال به‌روزرسانی کاتالوگ هستیم. لطفاً دو دقیقهٔ دیگر دوباره تلاش کنید."}';
    }""")
