"""Exercise the parcel migration and its reverse on an isolated PostgreSQL only."""
from pathlib import Path
import runpy

HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE.parent / 'backend/migrations'
NAME = '202612270001_order_tapin_parcels'
runner = runpy.run_path(str(HERE / 'test-isolated.py'))


def main():
    with runner['DisposableDatabase']() as db, runner['DisposableRedis']() as cache:
        db.redis = cache
        if db.command(['go', 'run', './cmd/migrate', '-dir', 'migrations']):
            raise RuntimeError('Migration failed')

        def execute(path):
            db.sql('SET ROLE test_runner;\n' + path.read_text(encoding='utf8'), db.database)

        execute(HERE / 'test_tapin_parcels.sql')
        execute(MIGRATIONS / (NAME + '.down.sql'))
        if db.sql("SELECT to_regclass('public.order_tapin_parcels') IS NULL", db.database) != 't':
            raise RuntimeError('Reverse migration left a relation')
        execute(MIGRATIONS / (NAME + '.up.sql'))
        execute(HERE / 'test_tapin_parcels.sql')
        print('Parcel migration constraints and up/down/up passed')


if __name__ == '__main__':
    main()
