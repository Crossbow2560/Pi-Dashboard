# Raspberry Pi deployment

Use a Raspberry Pi 4 with at least 2 GB of RAM or a Pi 5 running 64-bit Raspberry Pi OS Lite Bookworm or newer. Connect the HDMI display before boot. A high-endurance microSD card or SSD is a good choice for the database and image uploads. The initial installation requires internet access for system and npm packages.

Run the installer from the project directory over SSH. The kiosk takes over tty1, so a login on that console will end when Cage starts.

```sh
sudo ./scripts/install.sh --hostname board --port 8080
```

The installer asks for an IANA time zone when it has an interactive terminal. Press Enter to use the Pi’s existing zone. It enables network time, limits the system journal to 50 MB, and uses the NodeSource Node 22 package when needed. [NodeSource Debian setup](https://github.com/nodesource/distributions/blob/master/scripts/deb/setup_22.x)

Open [the editor](http://board.local:8080/) from a browser on the same LAN and set the first password. If your client cannot resolve mDNS names, substitute the Pi’s LAN IP. The HDMI display opens the local kiosk page at boot. Use `--no-kiosk` for a server-only installation or `--kiosk` to add the HDMI kiosk later. Use Tailscale on the Pi and remote client to reach the editor outside your LAN. Keep the router’s inbound port forwarding disabled.

## Update and remove

From your original Git checkout, run `./scripts/update.sh`. It fast-forwards the checkout, builds a fresh release and restarts the services. For a source archive, unpack the replacement and run its installer. Re-running the installer retains the configured hostname, port and kiosk setting. The server runs as `rpiboard` and the browser runs as `kiosk`. Application releases live under `/opt/rpi-board-releases` with a symlink at `/opt/rpi-board`. Data lives in `/var/lib/rpi-board`.

```sh
sudo ./scripts/uninstall.sh
```

Uninstallation retains board data. Add `--purge` to delete the database, stored images, backups, and the kiosk’s browser profile. Hostname, package installations, service accounts and time-zone changes persist.

## Backups and restore

The backup timer takes a consistent SQLite copy daily at 03:30 in the Pi’s time zone. It retains the most recent 14 copies under `/var/lib/rpi-board/backups/`. Copy the assets directory and the backups to separate storage to recover from card failure. To run and inspect a backup:

```sh
sudo systemctl start rpi-board-backup.service
sudo ls -lt /var/lib/rpi-board/backups/
systemctl list-timers rpi-board-backup.timer
```

Restore with the server stopped. Substitute the desired backup file below. The move step retains the prior database and any WAL files together in a recovery directory. Restore matching image assets separately when recovering onto fresh storage.

```sh
sudo systemctl stop rpi-board rpi-board-backup.timer rpi-board-backup.service
sudo -u rpiboard bash
cd /var/lib/rpi-board
save_dir=$(mktemp -d before-restore-XXXXXXXX)
mv board.db "$save_dir/"
for sidecar in board.db-wal board.db-shm; do
  if [ -f "$sidecar" ]; then mv "$sidecar" "$save_dir/"; fi
done
cp backups/board-REPLACE-WITH-BACKUP-TIMESTAMP.db board.db
sqlite3 -readonly board.db 'PRAGMA quick_check'
exit
sudo systemctl start rpi-board rpi-board-backup.timer
```

## Troubleshooting and hardware verification

```sh
systemctl status rpi-board rpi-board-kiosk
journalctl -b -u rpi-board -u rpi-board-kiosk
curl -fsS http://127.0.0.1:8080/api/health
loginctl seat-status seat0
```

Use the configured port in the health check. For a blank display, inspect the kiosk journal for seat or DRM errors and check that another desktop session has not claimed seat0. Cage starts Chromium with a dedicated profile in `/home/kiosk/.chromium-board`. A healthy server and failing kiosk can be diagnosed independently.

Physical Pi acceptance is pending. On the target Pi, verify cold boot to the HDMI kiosk, create and edit a note from another LAN device, disconnect and reconnect networking, and power-cycle after a save. Check rendering performance, idle CPU, long-run memory, and wake/blank behavior on the actual display.
