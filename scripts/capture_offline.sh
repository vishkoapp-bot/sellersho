#!/usr/bin/env bash
# Run on the Sellersho host. Creates a new private snapshot only.
set -euo pipefail
umask 077
previous=${1:-}
cd /opt/drup
sha=$(cat .deployed-commit)
[[ $sha =~ ^[a-f0-9]{40}$ ]]
[[ $(git rev-parse "$sha^{commit}") == "$sha" ]]
[[ -z $(git ls-tree -r --name-only "$sha" -- docs/fa backend/internal/networkreward) ]]
root=/opt/sellersho-offline
if [[ ! -e $root ]]; then mkdir -m 700 "$root"; fi
[[ ! -L $root && $(stat -c '%u:%a' "$root") == "$UID:700" ]]
(( $(df -Pk "$root" | awk 'END {print $4}') >= 12582912 ))
dst=$(mktemp -d "$root/$sha.XXXXXXXX")
echo "Snapshot $dst"
git archive --format=tar.gz -o "$dst/source.tar.gz" "$sha"
printf '%s\n' "$sha" > "$dst/commit"
# Copy only package bytes, never npm logs, auth files or application data.
npm=$(docker volume inspect --format '{{.Mountpoint}}' sellersho-npm-build-cache)
go=$(docker volume inspect --format '{{.Mountpoint}}' sellersho-go-mod-cache)
mkdir -p "$dst/npm/_cacache" "$dst/go"
cp -r "$npm/_cacache/content-v2" "$dst/npm/_cacache/"
cp -r "$go/cache/download/." "$dst/go/"
# A normal nodynamic build may skip indirect modules. Retain the previous
# verified proxy for missing files without overwriting newer cached bytes.
if [[ -n $previous ]]; then
  [[ $previous == "$root/"* && $previous == "$(realpath "$previous")" ]]
  (cd "$previous" && sha256sum --quiet -c SHA256SUMS)
  cp -rn "$previous/go/." "$dst/go/"
  if [[ -f $previous/worker-dependencies.tar ]]; then
    cp "$previous/worker-dependencies.tar" "$dst/"
  fi
fi
# The app's pinned builders and the exact local images serving this release.
git show "$sha:deploy.ps1" | grep -oE '(node|golang):[a-z0-9.-]+@sha256:[a-f0-9]{64}' | sort -u > "$dst/builders"
[[ $(wc -l < "$dst/builders") == 2 ]]
mapfile -t refs < "$dst/builders"
python_base=$(git show "$sha:backend/catalogphoto/Dockerfile" | awk '/^FROM /{print $2}')
refs+=(sellersho-alpine:3.19 "$python_base")
for container in drup_frontend drup_backend drup_postgres drup_redis drup-edge-1 drup-catalog-photos-worker-1 drup_grafana drup_prometheus drup_node_exporter drup_nginx_exporter; do
  id=$(docker inspect --type container --format '{{.Image}}' "$container")
  printf '%s %s\n' "$container" "$id" >> "$dst/runtime"
  refs+=("$id")
done
cd "$dst"
docker image inspect --format '{{.Id}}' "${refs[@]}" > image-ids
[[ $(wc -l < image-ids) == 14 ]]
nice -n 15 docker image save -o images.tar "${refs[@]}"
tar -tf images.tar > entries
grep -qx 'manifest.json' entries
# No snapshot is usable until its hashes and disconnected build pass.
find . -type f ! -path ./SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
sha256sum -c --quiet SHA256SUMS
du -sh .
echo "Captured $sha"
