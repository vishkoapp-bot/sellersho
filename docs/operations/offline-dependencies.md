# Disconnected builds and dependency recovery

The application serves its own JavaScript, CSS, Vazirmatn fonts and sample
catalog artwork. Build the production bundle and run
`node --test scripts/test-offline-assets.mjs` with Chrome available. The test
intercepts browser requests for the shop and three campaign documents,
serves files from dist, stubs the API and rejects off-site assets.
Use CHROME_PATH or PUPPETEER_EXECUTABLE_PATH for a system Chrome.

## Private snapshots

On the Sellersho host, use a root shell during a quiet period. Check that
no release is running, that the active revision matches the running app
and that the build caches correspond to the lock files. Use the reviewed
scripts from this revision. Capture writes a fresh directory under
`/opt/sellersho-offline` with mode 0700. Keep it private on the server.
Never use an archive from an untrusted source.

```sh
bash scripts/capture_offline.sh "$previous_verified_snapshot"
bash scripts/verify_offline.sh "$new_snapshot"
```

Use the full absolute directory printed by capture for the second command.
Keep the previous verified snapshot until the new one passes. Record the
SHA-256 of SHA256SUMS separately and compare it before any recovery.
The images archive, Git source, npm content and Go file proxy are separate
from the application runtime. The snapshot excludes database volumes,
uploads, TLS storage, deployment credentials and runtime environment files.
Continue protecting those with the normal server backup process.

For a first capture, omit the previous directory. A normal Go build may
skip indirect modules. For missing modules, run `go mod download` in a
trusted clean checkout of the exact version, verify with `go mod verify`
and copy only the required .info, .mod and .zip files from
`$(go env GOMODCACHE)/cache/download` into the matching paths under
`go/`. Keep the module names and versions from go.mod. Never disable
checksum checks. If npm reports a missing package, populate a clean cache
with the locked npm ci on Linux amd64 Alpine, skipping Puppeteer downloads.
Copy only the missing content-v2 data, excluding logs and configuration.

The photo worker image already includes Python, its libraries and U²-Netp.
For independent reconstruction, include `worker-dependencies.tar` at
the snapshot root. Prepare it in a clean directory with the release's
Python 3.12 slim Bookworm image on linux/amd64 while online.

```sh
python -m pip download --only-binary=:all: --require-hashes -r requirements.txt -d wheels
# Use the URL and SHA-256 from the same backend/catalogphoto/Dockerfile.
curl -fL "$model_url" -o u2netp.onnx
echo "$model_sha256  u2netp.onnx" | sha256sum -c -
tar -cf worker-dependencies.tar wheels u2netp.onnx
```

Verify transferred files independently before adding them to a new snapshot.
After supplementing an incomplete capture, check the original SHA256SUMS
first, then regenerate it from inside that private directory.

```sh
umask 077
sha256sum --quiet -c SHA256SUMS
find . -type f ! -path ./SHA256SUMS ! -path ./SHA256SUMS.new -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS.new
mv SHA256SUMS.new SHA256SUMS
sha256sum SHA256SUMS
```

Re-run verification. It checks the archive inventory against 14 image IDs,
starts disposable containers without network or host ports, checks the
worker, installs its dependencies if the tar is present, and builds the
frontend, server and migration runner. No migrations or service switches
run. Require both the worker installation result and the final build pass
for a complete snapshot. Refresh after dependency, base image or release
changes. An old wheel set will fail if the required packages change.

## Recovery boundaries

On an isolated recovery host, validate the manifest and import
`images.tar` with `docker image load -i images.tar`. Use a compatible Docker
image store that preserves the archived OCI digests. Check the image IDs
against runtime and builders. Some images were saved by ID and may need
their original local names restored on the isolated host. Refuse mismatches.
Re-run the verification script there before planning any release.

This procedure leaves live services and deploy.ps1 unchanged. Normal
server releases still fetch Git, and rebuilding a worker with the standard
Dockerfile uses external downloads. A production recovery or change to
that process needs its own isolated rehearsal and release approval.

DNS resolution, public certificate renewal and new custom-domain issuance,
OTP delivery, payment providers, shipping, trust badges and external
catalog imports still depend on their respective networks. Verify DNS
from domestic resolvers, maintain a separately tested secondary DNS plan
and track certificate expiry before a connectivity outage. Preserve real
provider verification, especially for sign-in and payment callbacks.
