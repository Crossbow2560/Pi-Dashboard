#!/usr/bin/env bash
set -euo pipefail
purge=false
case "${1:-}" in
  '') ;;
  --purge) purge=true ;;
  --help|-h) echo 'Usage: sudo scripts/uninstall.sh [--purge]'; exit ;;
  *) echo 'Usage: sudo scripts/uninstall.sh [--purge]' >&2; exit 2 ;;
esac
(( $# <= 1 && EUID == 0 )) || { echo 'Run with sudo and at most one option.' >&2; exit 1; }
for unit in rpi-board-kiosk.service rpi-board-backup.timer rpi-board.service; do
  if [[ -f /etc/systemd/system/$unit ]]; then systemctl disable --now "$unit"; fi
done
if [[ -f /etc/systemd/system/rpi-board-backup.service ]]; then systemctl stop rpi-board-backup.service; fi
rm -f /etc/systemd/system/rpi-board{,-kiosk,-backup}.service /etc/systemd/system/rpi-board-backup.timer \
  /etc/default/rpi-board /etc/systemd/journald.conf.d/rpi-board.conf
if [[ -L /opt/rpi-board && $(readlink /opt/rpi-board) == /opt/rpi-board-releases/release-* ]]; then rm /opt/rpi-board; fi
rm -rf /opt/rpi-board-releases
systemctl daemon-reload
systemctl restart systemd-journald
if [[ -e /var/lib/rpi-board-install/restore-tty1 ]]; then
  systemctl unmask getty@tty1.service
  systemctl start getty@tty1.service
  rm /var/lib/rpi-board-install/restore-tty1
  rmdir --ignore-fail-on-non-empty /var/lib/rpi-board-install
fi
if "$purge"; then
  rm -rf /var/lib/rpi-board /home/kiosk/.chromium-board
  echo 'Removed RPi Board and its stored data.'
else
  echo 'Removed RPi Board. Your data is in /var/lib/rpi-board.'
fi
