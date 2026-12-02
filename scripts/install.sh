#!/usr/bin/env bash
set -euo pipefail
usage() { echo 'Usage: sudo scripts/install.sh [--port N] [--no-kiosk|--kiosk] [--hostname NAME] [--resume]'; }
die() { echo "$*" >&2; exit 1; }
src=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
port=8080
name=board
kiosk_enabled=1
resume=0
if [[ -r /etc/default/rpi-board ]]; then
  previous=$(sed -n 's/^PORT=//p' /etc/default/rpi-board)
  port=${previous:-8080}
  name=$(hostname -s)
  if ! systemctl is-enabled --quiet rpi-board-kiosk.service; then kiosk_enabled=0; fi
fi
while (( $# )); do
  case "$1" in
    --port) [[ $# -ge 2 ]] || die 'Missing port'; port=$2; shift 2 ;;
    --hostname) [[ $# -ge 2 ]] || die 'Missing hostname'; name=$2; shift 2 ;;
    --resume) resume=1; shift ;;
    --no-kiosk) kiosk_enabled=0; shift ;;
    --kiosk) kiosk_enabled=1; shift ;;
    --help|-h) usage; exit ;;
    *) usage >&2; exit 2 ;;
  esac
done
[[ $port =~ ^[1-9][0-9]{0,4}$ && $port -le 65535 ]] || die 'Expected a TCP port from 1 to 65535'
[[ $name =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] || die 'Expected a lowercase hostname'
(( EUID == 0 )) || die 'Run this installer with sudo.'
command -v dpkg >/dev/null && [[ $(dpkg --print-architecture) == arm64 ]] || die 'Install on 64-bit Raspberry Pi OS.'
[[ -f "$src/package.json" ]] || die 'Run from an RPi Board checkout.'
if [[ -e /opt/rpi-board && ! -L /opt/rpi-board ]]; then
  die '/opt/rpi-board already exists as a directory. Move it aside before installing.'
fi
if (( ! resume )); then
  apt-get update
  apt-get install -y ca-certificates curl gnupg build-essential python3 avahi-daemon sqlite3 rsync git systemd-timesyncd
fi
if [[ ! -x /usr/bin/node || $(/usr/bin/node -p 'process.versions.node.split(".")[0]') != 22 ]]; then
  (( ! resume )) || die 'Resuming requires the Node 22 package from the first installation step.'
  install -d /usr/share/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --batch --yes --dearmor -o /usr/share/keyrings/nodesource.gpg
  chmod 0644 /usr/share/keyrings/nodesource.gpg
  cat >/etc/apt/sources.list.d/nodesource.sources <<REPO
Types: deb
URIs: https://deb.nodesource.com/node_22.x
Suites: nodistro
Components: main
Architectures: arm64
Signed-By: /usr/share/keyrings/nodesource.gpg
REPO
  apt-get update
  apt-get install -y nodejs
fi
[[ $(/usr/bin/node -p 'process.versions.node.split(".")[0]') == 22 ]] || die 'The system node executable must be Node 22.'
if (( kiosk_enabled )); then
  if (( ! resume )); then
    browser=chromium
    if ! apt-cache show chromium >/dev/null 2>&1; then browser=chromium-browser; fi
    apt-get install -y cage "$browser" libpam-systemd
  fi
  id kiosk >/dev/null 2>&1 || useradd --system --create-home --home-dir /home/kiosk --shell /usr/sbin/nologin kiosk
  for group in video render input; do
    if getent group "$group" >/dev/null; then usermod -aG "$group" kiosk; fi
  done
fi
id rpiboard >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/rpi-board --shell /usr/sbin/nologin rpiboard
install -d -m 0700 -o rpiboard -g rpiboard /var/lib/rpi-board
install -d -m 0755 /opt/rpi-board-releases
work=$(mktemp -d /opt/rpi-board-releases/build-XXXXXXXX)
cache=$(mktemp -d)
pending_link=/opt/rpi-board-releases/.next-${work##*/}
trap 'rm -rf -- "$cache"; rm -f -- "$pending_link"; if [[ -n "$work" ]]; then rm -rf -- "$work"; fi' EXIT
builder=${SUDO_USER:-nobody}
if [[ $builder == root ]]; then builder=nobody; fi
rsync -a --safe-links --exclude '/.git' --exclude '/.aws' --exclude '/.agents' --exclude '/.codex' \
  --exclude node_modules --exclude dist --exclude '/data' --exclude '/test-results' --exclude '/playwright-report' --exclude '.env*' "$src/" "$work/"
chown -R "$builder" "$work" "$cache"
(
  cd "$work"
  export PATH=/usr/bin:/bin
  install_mode=install
  if [[ -f package-lock.json ]]; then install_mode=ci; fi
  /usr/bin/sudo -u "$builder" -- env npm_config_cache="$cache" /usr/bin/npm "$install_mode" --include=dev --no-audit --no-fund
  /usr/bin/sudo -u "$builder" -- /usr/bin/npm run build
)
[[ -f "$work/apps/server/dist/index.js" ]] || die 'The server build did not produce its entry point.'
chown -R root:root "$work"
chmod -R a+rX,go-w "$work"
release="/opt/rpi-board-releases/release-${work##*/build-}"
mv "$work" "$release"
work=''
previous=$(readlink /opt/rpi-board || true)
ln -s "$release" "$pending_link"
mv -Tf "$pending_link" /opt/rpi-board
printf 'PORT=%s\n' "$port" >/etc/default/rpi-board
install -m 0644 "$release"/scripts/systemd/* /etc/systemd/system/
install -d /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=50M\nRuntimeMaxUse=50M\n' >/etc/systemd/journald.conf.d/rpi-board.conf
hostnamectl set-hostname "$name"
if [[ -t 0 ]]; then
  zone=$(timedatectl show -p Timezone --value)
  read -r -p "Time zone [$zone]: " chosen || chosen=''
  timedatectl set-timezone "${chosen:-$zone}"
fi
systemctl daemon-reload
systemctl restart systemd-journald
systemctl enable --now avahi-daemon systemd-timesyncd
systemctl enable rpi-board.service
systemctl restart rpi-board.service
if ! curl -fsS -o /dev/null --retry 15 --retry-all-errors --retry-delay 1 --max-time 3 "http://127.0.0.1:$port/api/health"; then
  if [[ -n $previous && -d $previous ]]; then
    ln -s "$previous" "$pending_link"
    mv -Tf "$pending_link" /opt/rpi-board
    systemctl restart rpi-board.service
  fi
  die 'The new server failed its health check. Inspect journalctl -u rpi-board.'
fi
systemctl enable --now rpi-board-backup.timer
if (( kiosk_enabled )); then
  if [[ $(systemctl is-enabled getty@tty1.service 2>/dev/null || true) != masked ]]; then
    install -d /var/lib/rpi-board-install
    touch /var/lib/rpi-board-install/restore-tty1
    systemctl mask --now getty@tty1.service
  fi
  systemctl enable rpi-board-kiosk.service
  systemctl restart rpi-board-kiosk.service
else
  systemctl disable --now rpi-board-kiosk.service
  if [[ -e /var/lib/rpi-board-install/restore-tty1 ]]; then
    systemctl unmask getty@tty1.service
    systemctl start getty@tty1.service
    rm /var/lib/rpi-board-install/restore-tty1
  fi
fi
# Preserve the preceding successful release as well as the active release.
for old in /opt/rpi-board-releases/release-*; do
  if [[ -d $old && $old != "$release" && $old != "$previous" ]]; then rm -rf -- "$old"; fi
done
printf 'Open http://%s.local:%s on your LAN to set the editor password.\n' "$name" "$port"
