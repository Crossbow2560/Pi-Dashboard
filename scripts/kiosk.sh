#!/usr/bin/env bash
set -euo pipefail
browser=$(command -v chromium || command -v chromium-browser)
setterm --blank 0 --powerdown 0 </dev/tty1 >/dev/tty1 || true
exec cage -- "$browser" --kiosk "http://127.0.0.1:${PORT:-8080}/view" \
  --ozone-platform=wayland --noerrdialogs --disable-infobars \
  --disable-session-crashed-bubble --no-first-run --disable-translate \
  --disable-pinch --overscroll-history-navigation=0 \
  --autoplay-policy=no-user-gesture-required --check-for-update-interval=2592000 \
  --password-store=basic --user-data-dir=/home/kiosk/.chromium-board
