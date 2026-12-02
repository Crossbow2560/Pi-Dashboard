#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "${DATA_DIR:-/var/lib/rpi-board}"
[[ -f board.db ]] || { echo 'board.db does not exist' >&2; exit 1; }
mkdir -p backups
# Serialize timer and manual backups. The staging copy is never a restore candidate.
exec 9>backups/.lock
flock 9
tmp=$(mktemp backups/.partial-XXXXXXXX)
trap 'rm -f -- "$tmp"' EXIT
sqlite3 -batch -bail -cmd '.timeout 10000' board.db "VACUUM INTO '$tmp'"
[[ $(sqlite3 -readonly "$tmp" 'PRAGMA quick_check') == ok ]]
mv -- "$tmp" "backups/board-$(date -u +%Y%m%dT%H%M%S%NZ).db"
export LC_ALL=C
shopt -s nullglob
copies=(backups/board-*.db)
if (( ${#copies[@]} > 14 )); then
  rm -f -- "${copies[@]:0:${#copies[@]}-14}"
fi
