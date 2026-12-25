# Rolling application releases

Production application releases keep the HTTPS edge, frontend Nginx process,
PostgreSQL, Redis, and upload storage in place. The release runner starts a
separate backend container from the staged binary, using the same runtime
configuration and shared data services as the active backend.

## Cutover

1. Confirm the current Nginx route resolves to one running backend and the
   backend version endpoint matches the recorded release. Reject a dirty,
   unpushed, or incompatible release before touching production.
2. Create and verify the normal encrypted deployment backup. Apply only
   manifest-verified migrations that pass the release compatibility checks.
3. Require enough available memory for the active backend's configured limit
   plus 256 MiB and at least 256 MiB free disk. Start a uniquely named
   candidate on the existing private Compose network.
   Publish only a random loopback API port for local probes. Keep the candidate
   on the same PostgreSQL, Redis, and upload mounts; keep runtime credentials
   in a mode-0600 temporary Compose file and remove it after startup.
4. Require `/api/ready`, database and Redis health, and `/api/version` to match
   the candidate commit and route contract. Run the write-path probe that rolls
   its synthetic transaction back.
5. Add new hashed browser assets without removing old ones. Publish the new
   contract and `index.html` last so already-open pages can still load their
   old assets.
6. Update every Nginx backend route, run `nginx -t`, then reload the existing
   frontend Nginx master. Keep the HTTPS edge serving throughout. Verify the
   routed API reports the candidate identity and run the read-only public
   health check.
7. Point Prometheus file discovery at the candidate's private Docker bridge
   address and verify its backend scrape is up. Only then send SIGTERM to the
   old backend. The application drains admitted HTTP work and its workers
   within the 30-second container stop budget. Keep the stopped old container
   and prior release available for recovery.

## Recovery

If candidate readiness, routing, version identity, health, write-path, or
observability checks fail, start the old backend if it has stopped, restore the
previous Nginx config in place, validate and reload Nginx, and verify the old
release through both the backend probe and frontend route. Restore the previous
Prometheus target and static entry files while retaining hashed assets from
both releases. Never restore the database over writes received after backup.

An incompatible migration, application contract, or infrastructure change is
not an application rolling release. It requires a separately reviewed and
tested plan. Do not use a service restart or maintenance window as a fallback
for a blocked rolling release.

## Isolated rehearsal

Before first production use or a rollout-mechanism change, rehearse the same
Compose candidate and Nginx cutover on a disposable stack. Use only synthetic
users, checkout rows, and fake payment callbacks. Keep signup, checkout, and
callback requests in flight during cutover; force a candidate readiness failure
before traffic shift; then force a post-shift failure and verify recovery.
Assert each idempotency key and callback event produces one committed write,
all accepted requests finish or receive a retryable response, and no provider
call reaches a real gateway. Record the tested commit SHA and any gaps before
production approval.
