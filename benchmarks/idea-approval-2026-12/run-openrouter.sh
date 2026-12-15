#!/usr/bin/env bash
# Run the December idea-approval ideas through one-key mode.
# This is not a parity result and it does not change the three-CLI benchmark.
set -euo pipefail
cd "$(dirname "$0")/../.."
exec node benchmarks/idea-approval-2026-12/lib/openrouter-run.cjs "$@"
