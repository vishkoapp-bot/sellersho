#!/usr/bin/env bash
# Verify a private capture without loading images, touching live volumes or publishing ports.
set -euo pipefail
umask 077
cd "${1:?pass the private snapshot directory}"
sha256sum -c --quiet SHA256SUMS
python3 - <<'PY'
import json
from pathlib import Path
import tarfile

with tarfile.open("images.tar") as archive:
    ids = Path("image-ids").read_text().splitlines()
    files = set(archive.getnames())
    images = json.load(archive.extractfile("manifest.json"))
    if len(ids) != 14 or len(images) != 14:
        raise SystemExit("Unexpected image count")
    for image_id in ids:
        if image_id.replace("sha256:", "blobs/sha256/") not in files:
            raise SystemExit("Missing image identity")
    for image in images:
        if not files.issuperset([image["Config"], *image["Layers"]]):
            raise SystemExit("Incomplete image layers")
PY
sha=$(cat commit)
[[ $sha =~ ^[a-f0-9]{40}$ ]]
node=$(grep '^node:' builders)
go=$(grep '^golang:' builders)
[[ $node =~ ^node:[a-z0-9.-]+@sha256:[a-f0-9]{64}$ ]]
[[ $go =~ ^golang:[a-z0-9.-]+@sha256:[a-f0-9]{64}$ ]]
while read -r id; do
  [[ $id =~ ^sha256:[a-f0-9]{64}$ ]]
  docker image inspect "$id" >/dev/null
done < image-ids
worker=$(awk '$1 == "drup-catalog-photos-worker-1" {print $2}' runtime)
[[ $worker =~ ^sha256:[a-f0-9]{64}$ ]]
run=(docker run --rm --pull=never --network=none --cpus=1 --pids-limit=256 --security-opt=no-new-privileges)
"${run[@]}" --memory=640m --read-only --tmpfs /tmp:size=16m "$worker" --check
echo 'Photo worker passed'
build=("${run[@]}" --memory=3g -v "$PWD/source.tar.gz:/source.tar.gz:ro" -w /app)
if [[ -f worker-dependencies.tar ]]; then
  python_base=$(tar -xOf source.tar.gz backend/catalogphoto/Dockerfile | awk '/^FROM /{print $2}')
  [[ $python_base =~ ^public\.ecr\.aws/docker/library/python:[a-z0-9.-]+@sha256:[a-f0-9]{64}$ ]]
  "${build[@]}" -v "$PWD/worker-dependencies.tar:/deps.tar:ro" -e OPENBLAS_NUM_THREADS=1 -e OMP_NUM_THREADS=1 "$python_base" sh -ec '
    tar -xf /deps.tar
    tar -xzf /source.tar.gz backend/catalogphoto
    hash=$(grep -oE "[0-9a-f]{64}" backend/catalogphoto/Dockerfile | tail -1)
    echo "$hash  u2netp.onnx" | sha256sum -c -
    python -m pip install --no-cache-dir --no-index --find-links=wheels --only-binary=:all: --require-hashes -r backend/catalogphoto/requirements.txt
    python backend/catalogphoto/worker.py --model /app/u2netp.onnx --check
  '
  echo 'Offline photo worker installation passed'
fi
"${build[@]}" -v "$PWD/npm:/cache:ro" -e PUPPETEER_SKIP_DOWNLOAD=true "$node" sh -ec '
  tar -xzf /source.tar.gz
  test ! -e docs/fa && test ! -e backend/internal/networkreward || exit 1
  cp -R /cache /tmp/npm
  npm ci --offline --cache=/tmp/npm --no-audit --no-fund
  npm run build
  test -s dist/index.html
  test -n "$(find dist/assets -name "*.woff2" -print -quit)"
'
"${build[@]}" -v "$PWD/go:/proxy:ro" -e GOPROXY=file:///proxy -e GOTOOLCHAIN=local \
  -e CGO_ENABLED=0 -e GOMAXPROCS=1 "$go" sh -ec '
  tar -xzf /source.tar.gz
  cd backend
  go mod download
  go mod verify
  export GOPROXY=off
  go build -mod=readonly -tags=nodynamic -buildvcs=false -trimpath -o /tmp/server ./cmd/server
  go build -mod=readonly -buildvcs=false -trimpath -o /tmp/migrate ./cmd/migrate
'
echo "Offline build passed: $sha"
