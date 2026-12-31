# Rolling application releases

`deploy.ps1` defaults to rolling releases on the existing HTTPS installation. It takes the existing verified database backup. A temporary copy of the active application shares PostgreSQL, Redis and upload storage. Caddy switches traffic to that copy, waits for the retired upstream connections to drain, and stays running while the canonical containers are replaced. The new origin passes the identity and write-path checks before Caddy switches back. Previous fingerprinted browser assets remain available.

The temporary containers have private addresses and no public port mappings. Scheduled jobs and the Bale event poll use their existing PostgreSQL locks while two backend instances overlap. A failed drain prevents the next replacement. The deployment refuses pending migrations and diffs affecting the existing edge, Docker, worker or monitoring configuration. Physical host failure, incompatible old and new application contracts, and simultaneous provider outages need separate coverage. A maintenance release uses `-AllowServiceRestart` after separate approval.

Run the Caddy cutover test on an isolated machine with `SELLERSHO_TEST_CADDY` pointing to an installed Caddy executable, then run `python -m unittest discover -s scripts -p test_deploy_rolling.py -v`. The test uses synthetic requests and localhost servers. Before the first production rollout, exercise the full Compose stack on staging with fake SMS/payment providers, active signup/checkout/callback requests and an intentional candidate failure. Check the uptime, persisted results, and one result per synthetic operation.

If a deployment is interrupted and `drup-bridge-frontend` or `drup-bridge-backend` remains, treat them as live until the active Caddy routes and canonical release version have been checked. Keep Caddy running while the temporary containers serve traffic. A new rolling deployment refuses to proceed until that state is resolved.

## External HTTPS observations

Run `python scripts/monitor_https.py --rounds 60 --interval 4` from a client outside the server during a release. This optional observer uses curl and does not change the rollout, readiness checks or recovery. Each round checks the public homepage, version and readiness separately. Compare the reported commit with the intended release after cutover.

Each JSON line includes the UTC batch start time, path and a random ID that matches the Caddy user agent `SellershoMonitor/<id>`. Curl reports elapsed milliseconds from the start of each transfer to each connection milestone. The three GETs share a TLS connection when possible. Reused connections can show zero setup times. A 200 in Caddy confirms server handling but cannot confirm that the client received the entire body. Compare the ID, status, response size and elapsed times before attributing a timeout to the application.

Each GET has a ten-second limit including up to five seconds for connection setup. Only transient transport failures get one fresh attempt. Both attempts remain in the log. Exit 0 means all first attempts passed, 2 means recovery was needed and 1 means at least one check failed. HTTP errors, invalid responses and certificate failures stay failed. Never use the observer to retry writes.

## One-time store link expansion

Ordinary rolling deployment still refuses migration changes. The separately approved plan is limited to the active base `188f0d8db1e29c52da46ffff46e2c4e74dd5f14b`, the application at `873bb0d00995fdf346b50a819ee2b6abdf83f429`, and the single pinned addition `202612260001_store_link_shares.up.sql`. It adds an empty per-store table with no backfill. The route manifest is a partial check. The new seller setup endpoints are registered in a helper. The plan also pins the reviewed application tree through the permitted Git diff.

Rehearse the exact pushed candidate before live approval. On a disposable Docker host, build Linux amd64 `old-app` from the base and `new-app` and `migrate-linux` from the candidate in a private directory. Use the deploy.ps1 Go flags and the corresponding ReleaseCommit and ReleaseContract for each server. Have the images in scripts/rehearse_store_link.py available locally. Build `sellersho-roll-app:17bf7bc0d4fa` from the fixture at Git revision `20ef7b57898158a3f81ff6d80d4805eb0328e17f` in scripts/release/rehearsal. The rehearsal does not pull or publish images.

Run `python scripts/rehearse_store_link.py <binary-directory>` with REHEARSAL_SHORT_IDLE unset for normal nginx keepalive. The optional value 1 shortens only the fixture idle timeout during local iteration. The script uses an internal network with no host ports, disposable PostgreSQL and Redis, shared uploads, real backend binaries, nginx, Caddy, and separate synthetic request handlers with a fake gateway. It exercises the migration runner, version and readiness rejection, traffic switching, drain, replay, and cold recovery. It compares the backup snapshot before and after applying the SQL to a restored copy. On the running stack it also checks for unexpected changes beyond scheduler state, job history and derived metrics. The Redis check is a marker. This test does not exercise public TLS, SSH, live provider integrations or the production backup destination. The PowerShell delivery test uses command shims. Temporary production container creation and resource checks have unit coverage.

Share the tested SHA, results and gaps. Only after separate release approval for that exact SHA, use `./deploy.ps1 -BuildOnServer -PrimaryHost sellersho.com -StoreLinkExpansionCommit <approved-full-SHA>` on the verified branch. Never combine with maintenance or edge setup. If the base, candidate or plan changes, review and rehearse again. The runner checks the existing edge, config files, identities, history, rollback floor, resources, verified backup exit status and spare readiness. It sets a 100 ms transaction lock wait, 3 s statement limit and 15 s runner deadline. These are ceilings for individual operations, not a guarantee of zero latency. An active writer can block the expansion. Investigate and retry only after the cause clears.

On failure retain accepted writes and the additive table. Never run down SQL or restore a dump over a live database. An interrupted commit can precede publication of the SQL file. Compare the ledger checksum, relation definition, pinned release file and persistent directory before restarting either backend. For a missing committed file, use the verified Mode A filing procedure in rollback-runbook.md. If routing, drain or compatibility is uncertain, retain both application pairs for inspection. Confirm the serving version, readiness and public panel assets with read-only probes after an approved release.


## Supplier amendment constraint expansion

The application pair is pinned to `a968b1cfa1768351c217c31a576ce7222f470d6a` and
`3aa797c4f72304199784309740b4b0f3dc16b14a`. The direct child on main contains
only release tooling, tests and this runbook. The server verifies that revision
against the fetched branch, extracts its scripts into a temporary private
directory, and builds both applications and the manifest from the pinned parent.
The application release ID stays at the parent.

Build the two Linux binaries and migration runner as in the previous rehearsal,
using the pinned commits above. Run
`python scripts/rehearse_store_link.py --amendments <binary-directory>`.
The harness checks the existing constraint, a contended alteration, the expanded
constraint, retry, traffic transfer, candidate failure and recovery with a
pending edit. The only SQL addition is `202612290001_product_amendments.up.sql`.
It adds one permitted entity type and leaves existing rows intact. The migration
requires a brief exclusive lock on pending_approvals. Keep the 100 ms lock and
3 s statement limits. A conflict must stop the release before traffic switches.

Share the rehearsal results and gaps, then obtain explicit approval for this
rollout. From the tested tools commit run
`./deploy.ps1 -BuildOnServer -PrimaryHost sellersho.com -ProductAmendmentCommit 3aa797c4f72304199784309740b4b0f3dc16b14a`.
Check release identity, readiness, HTTPS pages, fingerprinted assets, migration
history, persistent SQL and constraint with read-only probes. The old application
still processes requests under the previous rules until its traffic drains.
Previously loaded browser tabs may require refresh to display pending states.

For recovery retain the expanded constraint and every accepted write. Follow
the bridge and Mode A checks above. Never run down SQL on production. If the
previous code must serve after edits were submitted, defer reviews of those
edits until the new handler is available again. The old code cannot apply them.

## One-time warehouse Tapin expansion

This plan applies only from `553b13f7c741c978bd8ef51820e5f46c93585530` to
`c673beddf94a1e92371c65a5cfcdc653d73ad46b`. Use the tested tools-only
direct child on main. Both application builds and the release manifest use
the pinned parent. The ordinary rolling guard continues to reject migrations.

Build the three Linux binaries as above and run
`python scripts/rehearse_store_link.py --warehouse-tapin <binary-directory>`
with normal keepalive. Verify the restored snapshot, lock contention, retry,
readiness and revision rejection, concurrent writes and cold recovery. Confirm
the synthetic warehouse retains its new values across recovery. Report the
tested revisions, results, coverage gaps and direct-shipping impact for
separate approval before running
`./deploy.ps1 -BuildOnServer -PrimaryHost sellersho.com -WarehouseTapinCommit c673beddf94a1e92371c65a5cfcdc653d73ad46b`.

Only `202612300001_supplier_warehouse_tapin.up.sql` may run after backup.
It adds nullable text columns `tapin_shop_id` and `tapin_token_encrypted`
without defaults or backfill. A conflicting lock aborts the expansion with
the existing 100 ms lock limit and 3 s statement limit. Direct quotes and new
direct registrations require verified credentials at the actual warehouse.
Before cutover count affected warehouses, products and unregistered shipments
with read-only queries. Never copy shared credentials or print token values.

After cutover verify HTTPS, release ID, readiness, old and new assets,
migration history, persistent SQL checksum and both column definitions.
For recovery follow the bridge and Mode A procedure above. Keep the expanded
schema and accepted writes. Never run the down migration. Earlier code uses
the former supplier account rules until the new code serves traffic again.

## One-time pickup parcel release

The reviewed application on main advances from c673beddf94a1e92371c65a5cfcdc653d73ad46b
to cde038e2f5deb0f24b24c0c7e1c3c4b58708cb66. The deployment tools are its direct
child. The combined release uses the same backend as the pickup revision below.
The migration was introduced at 182455a562aa1d3f3eb719cdc5b4068721bc8b27,
which remains the compatibility floor. Recover with the combined revision after
traffic transfer. Use a clean checkout of the tools revision. Build the three private Linux
binaries per the store link rehearsal and run
`python scripts/rehearse_store_link.py --pickup-parcels <binary-directory>`.
Use normal idle timers. Run the isolated Caddy and delivery tests. Report results,
gaps, SHA and operational impact for explicit approval.

The active revision rejects new multiple pickups for a supplier. Confirm the
existing base, no open multi-pickup supplier order and no other writer creating
such orders. The pinned runner checks this condition before applying
202612300002_supplier_pickup_parcels.up.sql and verifies zero assignments before
traffic transfer. Only this no-backfill case is approved for rehearsal.
A verified backup, history checks, 100 ms lock and 3 s statement limits apply.
Stop on contention or any assignment. Reassess the plan if existing rows need splitting.

After approval only, run
`./deploy.ps1 -BuildOnServer -PrimaryHost sellersho.com -PickupParcelsCommit cde038e2f5deb0f24b24c0c7e1c3c4b58708cb66`.
Keep direct warehouse credentials separate. Requests without a complete account
or dimensions fail closed. Old open browser sessions may need to refresh to
select individual parcels.

Before public handoff an unready candidate leaves the existing upstream serving.
Once public reload begins, never automatically route back to old writers.
Preserve both pairs on ambiguous edge state. Inspect Caddy routing and probe
the revision and readiness of each upstream before repair. Keep accepted writes,
the verified migration file and its ledger entry. Recover forward using the
candidate or a later compatible binary. Verify primary HTTPS, identity, old
and new assets, ledger checksum, columns, unique index and shipment totals
read-only. Never run down SQL or restore a snapshot over accepted traffic.

## Catalog and supplier brands

The one-time transition from `8615f87` to `c7bcf74` uses the direct child
on main for tools only. Rehearse with
`python scripts/rehearse_store_link.py --catalog-topics <binary-directory>`
using old-app, new-app and migrate-linux built from these exact releases.
Exercise the proxy with stock idle timers. Check the restored database,
the contended lock and retry, link coverage, failed candidate, handoff and
forward recovery. Report results and obtain separate production approval.

After approval, use
`./deploy.ps1 -BuildOnServer -PrimaryHost sellersho.com -CatalogTopicsCommit c7bcf7475e10fd2ef04561f40aff8fe1755afe0f`.
The original HTTPS edge routes to a spare running the old release. While
it serves, supplier registration, activation, profile and catalog writes
and admin product, approval, category and niche writes return HTTP 503 with
Retry-After 120. Clients should retain input and retry after the transition.
No request is replayed. Keep imports paused during the handoff. Check the
old and new API signatures against their own revisions. Check the verified
backup, persistent files, history and empty pricing overrides before DDL.
Drain before migrating. Use a 100 ms migration lock timeout, 3 s statement
timeout and 15 s total runner limit. Verify the trigger, reservation index,
approval constraint, archived assignments and exact product topic sets.

With an unchanged ledger and a confirmed abort, resume the original upstream.
After migration or any uncertain result, preserve the current route and both
pairs. Inspect the active Caddy routes, readiness, ledger checksum, migration
file and upstream identities before forward repair. Never expose the previous
unguarded writers or overwrite accepted traffic with a backup. Bring up the
reviewed candidate or a compatible successor privately, verify the release,
then hand off and drain the spare. Check identity, readiness, assets and
catalog counts read-only.

## Supplier stock and cumulative price windows

The one-time plan advances from `ddc8cc342ae753eb1fbf340b0154b58bc8870294`
to `165080e14f50cf858aa7b5edf71115596ec1e959`. Use the direct child on
main for release tools only. Build the pinned Linux binaries with their
individual contract hashes as in the store link rehearsal. Run
`python scripts/rehearse_store_link.py --supplier-prices <binary-directory>`
with default idle timers. Check restored rows, migration lock contention,
retry, candidate rejection, in-flight synthetic requests and cold recovery
with the test rule and price event present. Report results and gaps first.

After separate production approval run
`./deploy.ps1 -BuildOnServer -PrimaryHost sellersho.com -SupplierPricesCommit 165080e14f50cf858aa7b5edf71115596ec1e959`.
Require verified backup, capacity and ledger checks. Only
`202701010001_supplier_price_windows.up.sql` may run. This creates empty
tables and indexes without rewriting product prices or prior decisions.
The runner uses a 2 s singleton wait, 100 ms migration lock wait,
3 s statement limit and 15 s deadline. The previous application continues
to queue supplier edits until traffic switches. Refresh previously opened
tabs for the new immediate and mixed edit receipts.

Keep the additive schema, SQL file and ledger on recovery. Inspect any
ambiguous commit against the pinned checksum before restarting an upstream.
Before exposure the previous application can continue serving. From the
first attempt to expose the candidate, retain both pairs on failure, inspect
actual Caddy routes and recover forward with the candidate or a compatible
successor. Never run the down SQL or overwrite new decisions with a dump.
Check public HTTPS, readiness, release identity, old and new assets,
history, table shape and index validity with read-only probes.
