# Tapin checkout release after d813a9c

Status is blocked for ordinary rolling deployment. The existing store-link exception does not apply. No service restart or production migration has been approved for this release.

## Stage one

Release the independent setup panel d813a9c from e1e0f17 through normal rolling mode after approval. The existing encrypted token storage requires no DDL. In the super admin warehouse tab, test the central shop and token, save, reload, then test the saved pair. The probe reads Post packing boxes and Tipax options. It does not quote, register or change a parcel. A server environment override disables editing. Keep the checkout change blocked until the saved account also passes a read-only price inquiry.

## Scope and gates

- The only new migration is `202612270001_order_tapin_parcels.up.sql`. Its SHA-256 is `7af7abec16c2841db7db3557713a2065f986e71e4502670042b59d8392e2af51`. It adds an empty table referencing orders and does not backfill old orders. Acquiring the foreign key lock can contend with active checkout.
- Confirm the active and proposed revisions, migration history, manifest and a verified backup with restricted permissions. Confirm the central account and its pickup city in the deployed configuration. Use a read-only price inquiry for both central and supplier origins. Never use a supplier account for central shipments.
- Check all sellable SKUs for measured grams, three dimensions in millimetres, matching inventory origin and an eligible box. A missing measurement, disconnected origin or oversized item prevents checkout. Do not substitute fabricated values or enable inactive products.
- The checkout customer pays the Post total including service charges, or the Tipax total send price. Both are converted once from rials to tomans. Post packaging tare is zero pending measured box weights. The quoting path uses the catalog reference value of the goods. Returns retain their separate formula. Confirm these choices with the owner.

## Separate rollout rehearsal required

Use `python scripts/test_tapin_parcels.py` for the disposable up/down/up and constraint tests. Never use the down SQL for live rollback. Before authorization, rehearse on isolated Compose using both exact application builds and synthetic data. Exercise migration lock contention, queued and in-flight signups, checkout, paid callbacks and replay. Verify the old binary can write with the expanded schema. Validate the new order, parcel amounts, multiple labels, interrupted second registration and reconciliation without retrying an accepted parcel. Reject a bad candidate and verify all acknowledged writes remain exactly once. Exercise recovery including old browser assets. A former checkout quote must be refreshed before submission.

Use only a separately rehearsed and approved release plan through deploy.ps1. Ordinary rolling mode refuses pending migrations and guarded diffs. A change to the release mechanism requires the full rehearsal in rolling-release.md. A maintenance window requires separate express approval.

## Verification and recovery

Keep the HTTPS edge and shared data services running. Require a verified backup before migration, check readiness and exact build identity before switching traffic, then verify public version, panel assets and read-only health. Keep existing orders and parcel records on recovery. Do not run the down script on live data. Never register another parcel after an uncertain outcome. Reconcile each provider reference first, including subsequent parcel suffixes. A prior binary cannot interpret multiple parcel snapshots, so suspend affected dispatches for reconciliation during recovery.
