#!/usr/bin/env bash
set -euo pipefail
# Run from any directory. No deployment, DNS, cloud account or node access.
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$here"
cargo fmt --all -- --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --locked
python3 ops/smoke.py target/debug/spyder-id-runtime
