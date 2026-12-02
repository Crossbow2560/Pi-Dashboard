# Implementation decisions

- The checkout root is the npm workspace. Shared TypeScript modules are imported directly so browser and server builds use the same schemas, coordinates and operation reducer.
- The editor and display use separate Vite builds. A compile-time display flag removes editing controls from the kiosk JavaScript.
- The LAN application uses port 8080. Development also offers a loopback-only Vite editor on 5173 for live source changes.
- Development seeds the Workbench board once. Production starts with an empty Main board. The temperature study uses labelled example points so the dev board also works on laptops.
- The demo workbench image was generated for RPi Board and ships locally.
- Fontsource supplies redistributable self-hosted Inter and JetBrains Mono fonts. Lucide’s Preact package supplies inline icons.
- esbuild produces a single server entry for systemd. TypeScript, ESLint and its TypeScript integration provide strict checking and linting.
- The QR code uses qrcode. The portable ZIP format uses fflate and includes an assets manifest to preserve dimensions and media types.
- The SQLite writer schedules a transaction on the first dirty change in each 250 ms interval so continuous editing also gets saved.
- Session cookies retain only a random secret in the browser. SQLite stores the hash and expiry. Logout invalidates the session across its sockets.
- Uncompressed Windows BMP pixels are decoded locally before WebP conversion. Animated GIFs retain their original animation.
- Each field’s draft stays in its focused input until blur. The editor keeps undo and redo histories in memory per board.
- The status bar holds zoom, fit, preview and bookmarks to leave room for editing tools. The More menu holds additional card types and shortcut help.
- Settings controls apply together on Save. Token, archive and snapshot actions execute immediately after any displayed confirmation.
- Tour steps start at 30 seconds. A pinned view uses the world camera plus the display’s actual reported board-area dimensions.
- HTTP chart sources share pollers by normalized configuration. Built-in metrics that the host does not expose are omitted.
- Board archives contain board documents, display settings and images. Passwords, sessions, push tokens and time-series history stay in the full SQLite backup.
- The installer builds in a separate release directory and switches the application symlink after a successful build. A failed server health check rolls back an existing release.
