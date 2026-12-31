param(
    [string]$SshHost = 'sellersho-newserver',
    [string]$Target = '/opt/drup',
    [string]$PrimaryHost = '',
    [switch]$EnableSSL,
    [switch]$MoveXray443,
    [switch]$RequirePrimaryHTTPS,
    [switch]$BuildOnServer,
    [string]$StoreLinkExpansionCommit = '',
    [string]$ProductAmendmentCommit = '',
    [string]$WarehouseTapinCommit = '',
    [string]$PickupParcelsCommit = '',
    [string]$CatalogTopicsCommit = '',
    [string]$SupplierPricesCommit = '',
    [switch]$AllowServiceRestart
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $root
if ($Target -ne '/opt/drup') { throw 'This deployment supports the verified /opt/drup installation only.' }
if ($MoveXray443 -and -not $EnableSSL) { throw 'MoveXray443 requires EnableSSL.' }
if ($PrimaryHost -and $PrimaryHost -notmatch '^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$') {
    throw 'PrimaryHost must be a hostname or IPv4 address without a scheme, path, port, or shell characters.'
}
function Run-Git([string[]]$GitArgs) {
    $result = & git -c "safe.directory=$($root.Replace('\','/'))" -c core.autocrlf=false @GitArgs
    if ($LASTEXITCODE -ne 0) { throw "Git failed: $($GitArgs[0])" }
    return $result
}
function Remote([string]$Script) {
    # Windows PowerShell adds CRLF after pipeline input. Exit before that
    # trailing record reaches the Linux shell; internal script lines use LF.
    ($Script.Replace("`r", '') + "`nexit 0`n") | & ssh -o BatchMode=yes -o ConnectTimeout=20 $SshHost bash -se
    if ($LASTEXITCODE -ne 0) { throw 'Remote deployment failed; review the rollback result above.' }
}
$commit = (Run-Git -GitArgs @('rev-parse','HEAD')).Trim()
$branch = (Run-Git -GitArgs @('branch','--show-current')).Trim()
$primaryHTTPSArg = if ($RequirePrimaryHTTPS) { '1' } else { '0' }
$primaryHostEnv = if ($PrimaryHost) { "SELLERSHO_PRIMARY_HOST='$PrimaryHost' " } else { '' }
if (($EnableSSL -or $MoveXray443 -or $RequirePrimaryHTTPS) -and -not $AllowServiceRestart) {
    throw 'Edge setup requires a separately approved maintenance release (-AllowServiceRestart).'
}
$releaseMode = if ($AllowServiceRestart) { '' } else { 'SELLERSHO_ROLLING=1 ' }
if ($StoreLinkExpansionCommit) {
    if ($StoreLinkExpansionCommit -cne $commit -or !$BuildOnServer -or $AllowServiceRestart -or $EnableSSL -or $MoveXray443 -or $RequirePrimaryHTTPS -or
        $SshHost -cne 'sellersho-newserver' -or $PrimaryHost -cne 'sellersho.com') {
        throw 'Store-link expansion requires the approved full HEAD, the existing sellersho.com edge, and an isolated server build without service restart.'
    }
    $releaseMode = "SELLERSHO_STORE_LINK_PLAN='$commit' "
}
if ((Run-Git -GitArgs @('status','--porcelain','--untracked-files=no'))) { throw 'Commit tracked changes before deployment.' }
if ((Run-Git -GitArgs @('rev-parse',"refs/remotes/origin/$branch")).Trim() -ne $commit) { throw 'Push the current commit before deployment.' }
# The release tools are a separate commit. Build and identify only the
# approved application archive, never the tools revision.
$toolsCommit = $commit
$runnerRoot = '$release'
$prepareRunner = ''
if ($ProductAmendmentCommit) {
    if ($ProductAmendmentCommit -cne '3aa797c4f72304199784309740b4b0f3dc16b14a' -or
        $branch -cne 'main' -or $StoreLinkExpansionCommit -or !$BuildOnServer -or $AllowServiceRestart -or
        $EnableSSL -or $MoveXray443 -or $RequirePrimaryHTTPS -or $SshHost -cne 'sellersho-newserver' -or
        $PrimaryHost -cne 'sellersho.com' -or (Run-Git -GitArgs @('rev-parse','HEAD^')) -cne $ProductAmendmentCommit) {
        throw 'Product amendment expansion requires the approved application and its release tools on main.'
    }
    $commit = $ProductAmendmentCommit
    $releaseMode = "SELLERSHO_AMENDMENT_PLAN='$commit' "
    $runnerRoot = '$runner'
    $prepareRunner = @"
set -o pipefail
runner=`$(mktemp -d /opt/drup/.amendment-tools.XXXXXXXX)
trap 'rm -rf -- "`$runner"' EXIT
git -C '$Target' archive '$toolsCommit' scripts | tar -xf - -C "`$runner"
"@
}
if ($WarehouseTapinCommit) {
    if ($ProductAmendmentCommit -or $WarehouseTapinCommit -cne 'c673beddf94a1e92371c65a5cfcdc653d73ad46b' -or
        $branch -cne 'main' -or $StoreLinkExpansionCommit -or !$BuildOnServer -or $AllowServiceRestart -or
        $EnableSSL -or $MoveXray443 -or $RequirePrimaryHTTPS -or $SshHost -cne 'sellersho-newserver' -or
        $PrimaryHost -cne 'sellersho.com' -or (Run-Git -GitArgs @('rev-parse','HEAD^')) -cne $WarehouseTapinCommit) {
        throw 'Warehouse Tapin expansion requires the approved application and its release tools on main.'
    }
    $commit = $WarehouseTapinCommit
    $releaseMode = "SELLERSHO_WAREHOUSE_TAPIN_PLAN='$commit' "
    $runnerRoot = '$runner'
    $prepareRunner = @"
set -o pipefail
runner=`$(mktemp -d /opt/drup/.warehouse-tapin-tools.XXXXXXXX)
trap 'rm -rf -- "`$runner"' EXIT
git -C '$Target' archive '$toolsCommit' scripts | tar -xf - -C "`$runner"
"@
}
if ($PickupParcelsCommit) {
    if ($WarehouseTapinCommit -or $ProductAmendmentCommit -or $PickupParcelsCommit -cne 'cde038e2f5deb0f24b24c0c7e1c3c4b58708cb66' -or
        $branch -cne 'main' -or $StoreLinkExpansionCommit -or !$BuildOnServer -or $AllowServiceRestart -or
        $EnableSSL -or $MoveXray443 -or $RequirePrimaryHTTPS -or $SshHost -cne 'sellersho-newserver' -or
        $PrimaryHost -cne 'sellersho.com' -or (Run-Git -GitArgs @('rev-parse','HEAD^')) -cne $PickupParcelsCommit) {
        throw 'Pickup parcel release requires the approved application and its release tools on main.'
    }
    $commit = $PickupParcelsCommit
    $releaseMode = "SELLERSHO_PICKUP_PARCELS_PLAN='$commit' "
    $runnerRoot = '$runner'
    $prepareRunner = @"
set -o pipefail
runner=`$(mktemp -d /opt/drup/.pickup-parcels-tools.XXXXXXXX)
trap 'rm -rf -- "`$runner"' EXIT
git -C '$Target' archive '$toolsCommit' scripts | tar -xf - -C "`$runner"
"@
}
if ($CatalogTopicsCommit) {
    if ($PickupParcelsCommit -or $WarehouseTapinCommit -or $ProductAmendmentCommit -or $CatalogTopicsCommit -cne 'c7bcf7475e10fd2ef04561f40aff8fe1755afe0f' -or
        $branch -cne 'main' -or $StoreLinkExpansionCommit -or !$BuildOnServer -or $AllowServiceRestart -or
        $EnableSSL -or $MoveXray443 -or $RequirePrimaryHTTPS -or $SshHost -cne 'sellersho-newserver' -or
        $PrimaryHost -cne 'sellersho.com' -or (Run-Git -GitArgs @('rev-parse','HEAD^')) -cne $CatalogTopicsCommit) {
        throw 'Catalog topics release requires the approved application and its release tools on main.'
    }
    $commit = $CatalogTopicsCommit
    $releaseMode = "SELLERSHO_CATALOG_TOPICS_PLAN='$commit' "
    $runnerRoot = '$runner'
    $prepareRunner = @"
set -o pipefail
runner=`$(mktemp -d /opt/drup/.catalog-topics-tools.XXXXXXXX)
trap 'rm -rf -- "`$runner"' EXIT
git -C '$Target' archive '$toolsCommit' scripts | tar -xf - -C "`$runner"
"@
}
if ($SupplierPricesCommit) {
    if ($CatalogTopicsCommit -or $PickupParcelsCommit -or $WarehouseTapinCommit -or $ProductAmendmentCommit -or $SupplierPricesCommit -cne '165080e14f50cf858aa7b5edf71115596ec1e959' -or
        $branch -cne 'main' -or $StoreLinkExpansionCommit -or !$BuildOnServer -or $AllowServiceRestart -or
        $EnableSSL -or $MoveXray443 -or $RequirePrimaryHTTPS -or $SshHost -cne 'sellersho-newserver' -or
        $PrimaryHost -cne 'sellersho.com' -or (Run-Git -GitArgs @('rev-parse','HEAD^')) -cne $SupplierPricesCommit) {
        throw 'Supplier prices release requires the approved application and its release tools on main.'
    }
    $commit = $SupplierPricesCommit
    $releaseMode = "SELLERSHO_SUPPLIER_PRICES_PLAN='$commit' "
    $runnerRoot = '$runner'
    $prepareRunner = @"
set -o pipefail
runner=`$(mktemp -d /opt/drup/.supplier-prices-tools.XXXXXXXX)
trap 'rm -rf -- "`$runner"' EXIT
git -C '$Target' archive '$toolsCommit' scripts | tar -xf - -C "`$runner"
"@
}
# SEC-01 (supervisor F-03, gate G-15): fail fast on a reintroduced
# secret literal before any build or upload. Only the non-Docker
# checks run here; the 2 Docker-dependent checks are Docker-host-only
# (see scripts/run_secret_checks_nodocker.py).
# Windows exposes a Store installation launcher even when Python is not installed.
$pythonExe = Get-Command python3, python -CommandType Application -All -ErrorAction SilentlyContinue |
    Where-Object { $_.Source -notlike '*\Microsoft\WindowsApps\*' } |
    Select-Object -First 1 -ExpandProperty Source
if (-not $pythonExe) { throw 'SEC-01 secret checks need python3 (or python) on PATH; refusing to deploy.' }
& $pythonExe scripts/run_secret_checks_nodocker.py $root
if ($LASTEXITCODE -ne 0) { throw 'SEC-01 production-secret checks failed; refusing to deploy.' }
# The release runner performs reviewed legacy adoption only after its verified
# database backup. This early check is deliberately read-only.
Remote @'
set -eu
ready=$(docker exec drup_postgres psql -U drup_admin -d drup_db -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='schema_migrations'")
if [ "$ready" != "1" ]; then
  echo 'DEPLOYMENT BLOCKED: production migration history is unavailable.' >&2
  exit 1
fi
'@
# Slow/unreliable client uploads can use the server's authenticated Git origin.
# Both applications still build from the exact pushed commit in an isolated release.
if ($BuildOnServer) {
    if ($branch -notmatch '^[A-Za-z0-9_./-]+$') { throw 'Unsupported deployment branch name.' }
    $sslArg = if ($EnableSSL) { '1' } else { '0' }
    $xrayArg = if ($MoveXray443) { '1' } else { '0' }
    Remote @"
set -eu
GIT_TERMINAL_PROMPT=0 git -C '$Target' fetch origin '$branch'
test "`$(git -C '$Target' rev-parse FETCH_HEAD)" = '$toolsCommit'
$prepareRunner
release='$Target/releases/$commit'
if [ -e "`$release" ]; then
  # A client connection can disappear after the remote build has completed
  # but before it prints the deployment result.  Reuse only a *complete*,
  # manifest-verified stage for this exact commit; a partial or foreign
  # directory remains a hard failure and is never deployed by a retry.
  test -f "`$release/release.json"
  test -f "`$release/dist/index.html"
  test -f "`$release/dist/contract.json"
  test -x "`$release/backend/bin/server-linux"
  test -x "`$release/backend/bin/migrate-linux"
  staged_commit=`$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["commit"])' "`$release/release.json")
  test "`$staged_commit" = "$commit"
  echo "Reusing verified staged release `$(printf %.12s "$commit") after a retry."
else
  mkdir -p "`$release"
  git -C '$Target' archive '$commit' | tar -xf - -C "`$release"
  test ! -e "`$release/docs/fa"
  test ! -e "`$release/backend/internal/networkreward"
  routes_hash=`$(python3 "`$release/scripts/release/contract_routes.py" "`$release/backend/cmd/server/main.go")
  docker run --rm -e PUPPETEER_SKIP_DOWNLOAD=true -v "`$release:/app" -v sellersho-npm-build-cache:/root/.npm -w /app node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 sh -c 'npm ci --no-audit --no-fund && npm run build && test -f /app/dist/index.html && test ! -L /app/node_modules && rm -rf -- /app/node_modules'
  # WebP's optional native loader needs glibc even with CGO off. Use the embedded codec on Alpine.
  docker run --rm -e CGO_ENABLED=0 -e GOMAXPROCS=1 -e RELEASE_COMMIT='$commit' -e RELEASE_CONTRACT="`$routes_hash" -v "`$release/backend:/app" -v sellersho-go-mod-cache:/go/pkg/mod -w /app golang:1.23@sha256:60deed95d3888cc5e4d9ff8a10c54e5edc008c6ae3fba6187be6fb592e19e8c0 sh -c 'mkdir -p bin && go build -tags=nodynamic -buildvcs=false -trimpath -ldflags "-s -w -X main.ReleaseCommit=`$RELEASE_COMMIT -X main.ReleaseContract=`$RELEASE_CONTRACT" -o bin/server-linux ./cmd/server && go build -buildvcs=false -trimpath -ldflags "-s -w" -o bin/migrate-linux ./cmd/migrate'
  # MIG-02 step 2 (D-1) -- the release manifest is built by
  # make_manifest.py, not hand-written: it carries the migration file
  # set + hashes, lastCompatibleRevision (recomputed from the
  # classification + git, currently ff57367), per-migration timeout
  # budgets and post-conditions. --repo is the install dir (a git
  # checkout; the staged release has no .git). Payment mode is real
  # with no PSP pair (documented live state; FIN-010 still blocked).
  python3 "`$release/scripts/release/make_manifest.py" --stage "`$release" --commit "$commit" --branch "$branch" --payment-mode real --repo '$Target'
  # REL-02 R-1: fail fast if the manifest step exited 0 without writing
  # release.json. deploy_remote.py would otherwise fail later, after both
  # builds, on the missing file (FileNotFoundError reading release.json).
  # Same fail-fast pattern as the test -f /app/dist/index.html guard above.
  test -f "`$release/release.json"
fi
python3 "`$release/scripts/release/check_runtime.py" "`$release" "$commit"
${primaryHostEnv}${releaseMode}python3 "$runnerRoot/scripts/deploy_remote.py" '$Target' '$commit' '$sslArg' '$xrayArg' '$primaryHTTPSArg'
"@
    Write-Host "Deployed commit $commit (built on server)"
    return
}
# Only committed source enters a release; local documents, credentials and
# the paused network-reward files are excluded by git archive.
$stage = Join-Path $root "releases\$commit"
if (Test-Path -LiteralPath $stage) { throw "Release already staged: $stage" }
New-Item -ItemType Directory -Path $stage -Force | Out-Null
$sourceTar = Join-Path $root "releases\source-$commit.tar"
Run-Git -GitArgs @('archive','--format=tar',"--output=$sourceTar",'HEAD') | Out-Null
& tar -xf $sourceTar -C $stage
if ($LASTEXITCODE -ne 0) { throw 'Source extraction failed.' }
$routesHash = & $pythonExe (Join-Path $stage 'scripts/release/contract_routes.py') (Join-Path $stage 'backend/cmd/server/main.go')
if ($LASTEXITCODE -ne 0 -or $routesHash -cnotmatch '^[0-9a-f]{64}$') { throw 'Staged API route contract could not be computed.' }
& npm run build
if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
Copy-Item -LiteralPath (Join-Path $root 'dist') -Destination (Join-Path $stage 'dist') -Recurse
New-Item -ItemType Directory -Path (Join-Path $stage 'backend\bin') -Force | Out-Null
$previousGoOS = $env:GOOS; $previousGoArch = $env:GOARCH; $previousCGO = $env:CGO_ENABLED
Push-Location (Join-Path $stage 'backend')
try {
    $env:GOOS = 'linux'; $env:GOARCH = 'amd64'; $env:CGO_ENABLED = '0'
    & go build -tags=nodynamic -buildvcs=false -trimpath -ldflags "-s -w -X main.ReleaseCommit=$commit -X main.ReleaseContract=$routesHash" -o bin/server-linux ./cmd/server
    if ($LASTEXITCODE -ne 0) { throw 'Backend build failed.' }
    & go build -buildvcs=false -trimpath -ldflags '-s -w' -o bin/migrate-linux ./cmd/migrate
    if ($LASTEXITCODE -ne 0) { throw 'Migration runner build failed.' }
} finally {
    Pop-Location
    $env:GOOS = $previousGoOS; $env:GOARCH = $previousGoArch; $env:CGO_ENABLED = $previousCGO
}
# MIG-02 step 2 (D-1) -- the release manifest is built by
# make_manifest.py, not hand-written (see the BuildOnServer path
# above for what it carries). It runs after both builds so the
# binaries and dist/index.html exist in the stage, and before the
# tarball is packed so dist/contract.json is included in it.
& $pythonExe scripts/release/make_manifest.py --stage $stage --commit $commit --branch $branch --payment-mode real --repo $root
if ($LASTEXITCODE -ne 0) { throw 'Release manifest build failed.' }
$artifact = Join-Path $root "releases\release-$commit.tar.gz"
& $pythonExe scripts/release/package_local.py $stage $sourceTar $artifact
if ($LASTEXITCODE -ne 0) { throw 'Release packaging failed.' }
$digest = (Get-FileHash -LiteralPath $artifact -Algorithm SHA256).Hash.ToLowerInvariant()
Remote "mkdir -p '$Target/incoming' '$Target/releases'"
& scp -o BatchMode=yes -o ConnectTimeout=20 $artifact "${SshHost}:$Target/incoming/$commit.tar.gz"
if ($LASTEXITCODE -ne 0) { throw 'Release upload failed.' }
$sslArg = if ($EnableSSL) { '1' } else { '0' }
$xrayArg = if ($MoveXray443) { '1' } else { '0' }
Remote @"
set -eu
echo '$digest  $Target/incoming/$commit.tar.gz' | sha256sum -c -
umask 022
mkdir '$Target/releases/$commit'
tar --no-same-owner --no-same-permissions -xzf '$Target/incoming/$commit.tar.gz' -C '$Target/releases/$commit'
python3 '$Target/releases/$commit/scripts/release/check_runtime.py' '$Target/releases/$commit' '$commit'
${primaryHostEnv}${releaseMode}python3 '$Target/releases/$commit/scripts/deploy_remote.py' '$Target' '$commit' '$sslArg' '$xrayArg' '$primaryHTTPSArg'
"@
Write-Host "Deployed commit $commit"
