#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
git pull --ff-only
if (( EUID == 0 )); then exec scripts/install.sh "$@"; fi
exec sudo scripts/install.sh "$@"
