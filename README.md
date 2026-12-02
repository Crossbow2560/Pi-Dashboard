# RPi Board

RPi Board turns a Raspberry Pi and HDMI monitor into a shared bulletin board. Open the editor from your local network to arrange notes, checklists, images, ink and charts. The read-only kiosk follows the editor live, holds a pinned view or cycles through a tour.

![The Workbench sample board in the editor](docs/editor.png)

## Run on a laptop

Use Node.js 22 LTS, npm and a Chromium-based browser. From this directory run

```sh
npm ci
npm run dev
```

Open [the editor](http://localhost:8080) and set a password of at least eight characters. Open [the kiosk](http://localhost:8080/view) in another window. A development Workbench board provides sample cards. The additional [Vite editor](http://localhost:5173) supports hot module replacement on the development machine.

From a second device on the same LAN, open the editor using the host’s LAN IP and port. Set the first password before handing out the address. A new remote browser signs in before opening the display. To allow password-free read-only displays across the LAN, set `ALLOW_LAN_VIEW=1` on the server.

To run the compiled application, use `npm run build` followed by `npm start`. Use `NODE_ENV=production` and set `DATA_DIR` to an available writable directory for a fresh, empty production board.

## Install on a Raspberry Pi

On a Pi 4 or 5 running 64-bit Raspberry Pi OS, copy this checkout onto the Pi and run

```sh
sudo ./scripts/install.sh --hostname board --port 8080
```

Open [the installed editor](http://board.local:8080). The installer configures the service, Cage/Chromium HDMI kiosk and a daily backup. Use a high-endurance SD card or SSD. Keep the editor on your LAN. For remote access, connect the Pi and your device through Tailscale and use the Pi’s tailnet address. Leave router port forwarding disabled.

The [deployment guide](scripts/README.md) covers headless installation, update, uninstall, service logs, backup recovery and physical Pi checks.

## Work with the board

- Double-click empty space for a note. Paste text or an image, or drag image files onto the canvas.
- Use **V** to select, **H** to pan, **P** to draw and **E** to erase. **1–8** choose an ink colour. **[** and **]** change brush size.
- Drag card headers to move cards. Drag a corner to resize. Shift-click to select multiple cards, or Shift-drag a selection rectangle.
- Use **F** to fit the board, **Ctrl+0** for 100%, **Ctrl+Z** to undo and **Ctrl+Shift+Z** to redo.
- Use the board-name menu to create and switch boards. Choose **More → Saved views** to bookmark a camera position.
- Click **Live** to pin the current view. Use the monitor menu to send a new view or open the kiosk. Settings contains the tour, clock, weather and night-dimming controls.
- Select a chart to change its type, time window, sources and styling. Sources include Pi metrics, pushed values, manual rows and HTTP JSON endpoints.

![The read-only HDMI view with the board name, date, clock and live cards](docs/kiosk.png)

## Push a reading

Create a token under **Settings → Access**. Copy it while it is visible. In a chart’s Data tab choose **Push key** and enter `demo.x`. From a shell on the local network run

```sh
read -rsp 'RPi Board token: ' BOARD_TOKEN
echo
curl --fail-with-body http://board.local:8080/api/series/demo.x \
  -H "Authorization: Bearer $BOARD_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"value":42}'
unset BOARD_TOKEN
```

The body also accepts `{"points":[{"ts":1800000000000,"value":42}]}` with epoch milliseconds. One request can contain up to 1,000 points. Tokens grant series ingestion only.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Version, uptime and editor address |
| `GET /api/auth/me` | First-run and session state |
| `GET /api/boards` and `GET /api/boards/:id` | Board list and full document |
| `GET /api/series/:key?from=…&to=…&points=600` | Bucketed time-series readings |
| `POST /api/series/:key` | Token-authenticated ingestion |
| `GET /api/export` and `POST /api/import` | Portable ZIP export and restore |
| `GET /api/boards/:id/snapshots` | List retained board revisions |
| `/ws` | Live operations, camera, drag, ink, settings and series subscriptions |

## Storage and configuration

Development data lives in `./data`. The installed service uses `/var/lib/rpi-board`. The app reads `PORT`, `HOST`, `DATA_DIR`, `ALLOW_LAN_VIEW` and `TRUST_PROXY`. Optional settings can live in `.env` inside the data directory. Enable proxy trust only behind a reverse proxy you administer.

Changed boards receive a snapshot every 15 minutes, with 48 retained per board. **Settings → Backup** restores a snapshot or imports a ZIP. ZIP import replaces the current boards and display settings. For full disaster recovery, keep both the SQLite backup and the assets directory. The installed backup timer retains 14 daily database copies.

## Checks

```sh
npm run check
npm run test:e2e
RPI_SOAK=1 npm run test:e2e -- tests/soak.spec.ts
```

The browser tests use an isolated temporary database and system Chromium. Set `CHROMIUM_PATH` if the binary is outside `/usr/bin/chromium`. The soak test makes 20 edits per minute for an hour and measures Chromium heap growth after garbage collection.

The one-hour desktop Chromium soak completed 1,200 edits and passed the heap-growth limit of 20%. A clean Node 22 installation passed typechecking, linting, unit tests and production bundling.

Desktop tests exercise two-browser synchronization, server write rejection, image conversion, chart ingestion, leadership, camera math, undo/redo, network loss and crash recovery. Cold boot to HDMI, Pi frame rate, idle CPU and 24-hour memory usage require measurements on physical Pi hardware.

If the kiosk shows **No data yet**, check the metric name, pushed key or HTTP source test. If the editor cannot connect, check `/api/health` and verify the editor is using the same host and port for HTTP and WebSocket traffic. The kiosk keeps the last cached board while reconnecting. Offline page reload requires a service-worker-capable origin, such as the Pi launcher’s localhost URL.

See [implementation decisions](DECISIONS.md) for defaults and dependency choices.
