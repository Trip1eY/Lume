#!/usr/bin/env bash
# Run the real offline installer and TIFA CLI on an Apple Silicon CI runner.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo "The TIFA smoke test requires a native Apple Silicon macOS runner." >&2
  exit 1
fi

manifest=src-tauri/src/lyric_ai/manifest-macos-arm64.json
work="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/lume-tifa.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT

# Use exactly the three upstream inputs pinned into the app. Never extract the
# archive here: the Rust installer must verify and install its own members.
jq -er '
  [.archive, .dictionaries[]]
  | if length != 3 or (map(.name) | unique | length) != 3
    then error("Expected one TIFA archive and two distinct dictionaries")
    else .[] | [.name, .bytes, .sha256, .url] | @tsv end
' "$manifest" > "$work/assets.tsv"

files=()
while IFS=$'\t' read -r name bytes sha url; do
  if [[ ! "$name" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ || ! "$bytes" =~ ^[1-9][0-9]*$ ]]; then
    echo "Invalid TIFA asset name or size." >&2
    exit 1
  fi
  path="$work/$name"
  curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 180 --retry 2 --retry-all-errors --max-filesize "$bytes" \
    --output "$path" --url "$url"
  hash="$(shasum -a 256 < "$path")"
  if [[ "$(wc -c < "$path")" -ne "$bytes" || "${hash%% *}" != "$sha" ]]; then
    echo "Size or SHA-256 mismatch for $name." >&2
    exit 1
  fi
  files+=("$path")
done < "$work/assets.tsv"

zip -q -0 -j "$work/tifa.zip" "${files[@]}"
LUME_TEST_TIFA_ZIP="$work/tifa.zip" cargo test --locked --manifest-path src-tauri/Cargo.toml \
  --lib lyric_ai::store::tests::macos_archive_smoke -- --ignored | tee "$work/result.log"

# Cargo also exits successfully when a test filter matches nothing.
if ! grep -Fq 'test result: ok. 1 passed; 0 failed;' "$work/result.log"; then
  echo "The macOS TIFA smoke test did not run exactly once." >&2
  exit 1
fi
