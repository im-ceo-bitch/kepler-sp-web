#!/usr/bin/env bash
# Build the pinned runtime, then run the browser and API on one loopback origin.
set -euo pipefail
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
command -v node >/dev/null || { echo 'Для запуска установите Node.js 24.' >&2; exit 1; }
command -v cargo >/dev/null || { echo 'Для запуска установите Rust 1.90 и Cargo.' >&2; exit 1; }
# Resolve the same target path in Cargo and in the launcher, including when set by the user.
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$root/id-backend/target}"
if [[ "$CARGO_TARGET_DIR" != /* ]]; then export CARGO_TARGET_DIR="$root/$CARGO_TARGET_DIR"; fi
(cd id-backend && cargo build --locked)
exec node id-web/scripts/connected.mjs "$@"
