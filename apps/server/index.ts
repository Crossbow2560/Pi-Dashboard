import Fastify, { type FastifyRequest } from "fastify";
import ws from "@fastify/websocket";
import statics from "@fastify/static";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import Database from "better-sqlite3";
import sharp from "sharp";
import { decodeBmp } from "./bmp";
import QRCode from "qrcode";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { derivePassword,LoginLimiter } from "./auth";
import { startWeather } from "./weather";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  readdirSync,
  unlinkSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { hostname } from "node:os";
import type { WebSocket } from "ws";
import { z } from "zod";
import {
  id,
  uid,
  reduce,
  newBoard,
  defaults,
  boardSchema,
  settingsSchema,
  cameraSchema,
  opSchema,
  strokeDelta,
  num,
  type Board,
  type Settings,
} from "../../packages/shared/model";
import { seed } from "./seed";
import { registerSeries } from "./series";
const production = process.env.NODE_ENV === "production";
const dir = resolve(
  process.env.DATA_DIR || (production ? "/var/lib/rpi-board" : "data"),
);
if (existsSync(join(dir, ".env"))) process.loadEnvFile(join(dir, ".env"));
mkdirSync(join(dir, "assets"), { recursive: true });
const app = Fastify({
  trustProxy: process.env.TRUST_PROXY === "1",
  logger: false,
});
const db = new Database(join(dir, "board.db"));
db.pragma("journal_mode=WAL");
db.pragma("synchronous=NORMAL");
db.exec(`CREATE TABLE IF NOT EXISTS boards(id TEXT PRIMARY KEY,name TEXT,position INTEGER,rev INTEGER,doc_json TEXT,camera_json TEXT,created_at INTEGER,updated_at INTEGER);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value_json TEXT);
CREATE TABLE IF NOT EXISTS auth(password_hash TEXT,salt TEXT);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,expires INTEGER);
CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,board_id TEXT,mime TEXT,w INTEGER,h INTEGER,bytes INTEGER,created_at INTEGER,orphan_since INTEGER);
CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY,board_id TEXT,created_at INTEGER,doc_json TEXT);`);
const boards = new Map<string, Board>();
for (const row of db
  .prepare("SELECT doc_json FROM boards ORDER BY position")
  .all() as { doc_json: string }[]) {
  const b = boardSchema.parse(JSON.parse(row.doc_json));
  boards.set(b.id, b);
}
const dirty = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
const upsert = db.prepare(
  "INSERT OR REPLACE INTO boards VALUES (?,?,?,?,?,?,?,?)",
);
function flush() {
  clearTimeout(timer);
  db.transaction(() => {
    for (const key of dirty) {
      const b = boards.get(key);
      if (b)
        upsert.run(
          b.id,
          b.name,
          b.position,
          b.rev,
          JSON.stringify(b),
          JSON.stringify(b.camera),
          b.createdAt,
          b.updatedAt,
        );
    }
  })();
  dirty.clear();
  timer = undefined;
}
function save(b: Board) {
  boards.set(b.id, b);
  dirty.add(b.id);
  timer ??= setTimeout(flush, 250);
}
if (!boards.size) {
  save(seed(!production));
  flush();
}
const saved = db
  .prepare("SELECT value_json FROM settings WHERE key='global'")
  .get() as { value_json: string } | undefined;
let settings: Settings = saved
  ? settingsSchema.parse(JSON.parse(saved.value_json))
  : defaults([...boards.keys()][0]);
// Earlier releases wrote 24-hour defaults directly into the HUD and clock cards.
if (!db.prepare("SELECT 1 FROM settings WHERE key='clock_format_v2'").get()) {
  db.transaction(() => {
    settings.kiosk.hud.hour12 = true;
    for (const board of boards.values()) {
      if (!board.items.some(i => i.type === "clock" && i.hour12 === false)) continue;
      for (const item of board.items) {
        if (item.type === "clock" && item.hour12 === false) delete item.hour12;
      }
      board.rev++;
      board.updatedAt = Date.now();
      save(board);
    }
    flush();
    db.prepare("INSERT OR REPLACE INTO settings VALUES('global',?)").run(JSON.stringify(settings));
    db.prepare("INSERT INTO settings VALUES('clock_format_v2','true')").run();
  })();
}
function persist() {
  db.prepare("INSERT OR REPLACE INTO settings VALUES('global',?)").run(
    JSON.stringify(settings),
  );
  broadcast({ t: "settings", settings });
}
await app.register(cookie);
await app.register(ws, { options: { maxPayload: 262144 } });
await app.register(multipart, {
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
});
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const editor = (r: FastifyRequest) =>
  Boolean(
    r.cookies.rb_session &&
    db
      .prepare("SELECT 1 FROM sessions WHERE hash=? AND expires>?")
      .get(hash(r.cookies.rb_session), Date.now()),
  );
const display = (r: FastifyRequest) =>
  ["::1", "127.0.0.1", "::ffff:127.0.0.1"].includes(r.ip) ||
  process.env.ALLOW_LAN_VIEW === "1";
const read = (r: FastifyRequest) => display(r) || editor(r);
const error = (message: string, statusCode = 400) =>
  Object.assign(new Error(message), { statusCode });
app.addHook("onRequest", async (r, res) => {
  res
    .header("X-Content-Type-Options", "nosniff")
    .header(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; object-src 'none'",
    );
  if (r.headers.origin && new URL(r.headers.origin).host !== r.headers.host)
    throw error("Origin mismatch", 403);
  const p = r.routeOptions.url || r.url.split("?")[0];
  if (p === "/ws" && !r.headers.origin)
    throw error("WebSocket origin required", 403);
  if (
    p === "/view" ||
    p === "/view.html" ||
    p === "/assets/:boardId/:assetId"
  ) {
    if (!read(r)) throw error("Sign in to view this board", 403);
  }
  if (
    p.startsWith("/api/") &&
    !p.startsWith("/api/auth/") &&
    !["/api/health", "/api/qr.svg"].includes(p) &&
    !p.startsWith("/api/series") &&
    !p.startsWith("/api/tokens") &&
    p !== "/api/sources/test" &&
    !editor(r)
  )
    throw error("Sign in required", 401);
});
app.setErrorHandler((e, _r, res) => {
  const err = e as Error & { statusCode?: number };
  res.code(e instanceof z.ZodError ? 400 : err.statusCode || 500).send({
    error:
      e instanceof z.ZodError
        ? "Invalid input"
        : err.statusCode
          ? err.message
          : "Request failed",
  });
});
app.get("/api/health", () => ({
  ok: true,
  version: "1.0.0",
  uptime: process.uptime(),
  editorUrl: "http://" + hostname() + ".local:" + (process.env.PORT || 8080),
}));
const password = z.object({ password: z.string().min(8).max(512) });
const authRow = () =>
  db.prepare("SELECT * FROM auth LIMIT 1").get() as
    { password_hash: string; salt: string } | undefined;
app.get("/api/auth/me", (r) => ({
  authenticated: editor(r),
  needsSetup: !authRow(),
}));
const attempts=new LoginLimiter();
setInterval(()=>{attempts.prune();db.prepare("DELETE FROM sessions WHERE expires<=?").run(Date.now())},86400000).unref();
for (const mode of ["setup", "login"])
  app.post("/api/auth/" + mode, async (r, res) => {
    const now=Date.now();
    const { password: p } = password.parse(r.body);
    const row = authRow();
    if (mode === "setup" && row) throw error("Password already set", 409);
    const salt = row?.salt || randomBytes(16).toString("hex");
    if(!attempts.reserve(r.ip,now))throw error("Try again later",429);
    const digest=await derivePassword(p,salt);
    if (mode === "setup") {
      if (authRow()) throw error("Password already set", 409);
      db.prepare("INSERT INTO auth VALUES(?,?)").run(
        digest.toString("hex"),
        salt,
      );
    } else if (
      !row ||
      !timingSafeEqual(digest, Buffer.from(row.password_hash, "hex"))
    ) {
      throw error("Incorrect password", 401);
    }
    attempts.clear(r.ip);
    const token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO sessions VALUES(?,?)").run(
      hash(token),
      now + 2592000000,
    );
    res.setCookie("rb_session", token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 2592000,
    });
    return { ok: true };
  });
app.post("/api/auth/logout", (r, res) => {
  db.prepare("DELETE FROM sessions WHERE hash=?").run(
    hash(r.cookies.rb_session || ""),
  );
  res.clearCookie("rb_session", { path: "/" });
  return { ok: true };
});
const params = (r: FastifyRequest) => r.params as Record<string, string>;
const get = (key: string) => {
  const b = boards.get(key);
  if (!b) throw error("Board not found", 404);
  return b;
};
const list = () =>
  [...boards.values()]
    .sort((a, b) => a.position - b.position)
    .map(({ id, name, position, items }) => ({
      id,
      name,
      position,
      itemCount: items.length,
    }));
app.get("/api/boards", list);
app.get("/api/boards/:id", (r) => get(params(r).id));
app.post("/api/boards", (r) => {
  const { name } = boardSchema.pick({ name: true }).parse(r.body);
  const b = newBoard(name, Math.max(...list().map((v) => v.position)) + 1);
  save(b);
  boardList();
  return b;
});
app.patch("/api/boards/:id", (r) => {
  const b = get(params(r).id);
  const patch = boardSchema
    .pick({ name: true, position: true })
    .partial()
    .parse(r.body);
  if (patch.position !== undefined) {
    const order = list()
      .map((v) => v.id)
      .filter((key) => key !== b.id);
    order.splice(Math.max(0, Math.trunc(patch.position)), 0, b.id);
    order.forEach((key, i) => {
      const entry = get(key);
      entry.position = i;
      save(entry);
    });
  }
  if (patch.name) b.name = patch.name;
  b.rev++;
  save(b);
  broadcast({ t: "snapshot", board: b }, (p) => p.board === b.id);
  boardList();
  return b;
});
app.delete("/api/boards/:id", (r) => {
  const b = get(params(r).id);
  boards.delete(b.id);
  db.prepare("DELETE FROM boards WHERE id=?").run(b.id);
  if (!boards.size) save(newBoard("Main"));
  const first = list()[0].id;
  if (settings.activeBoardId === b.id) settings.activeBoardId = first;
  if (settings.kiosk.pinned?.boardId === b.id) {
    settings.kiosk.mode = "follow";
    settings.kiosk.pinned = null;
  }
  settings.kiosk.tour.steps = settings.kiosk.tour.steps.filter(
    (s) => s.boardId !== b.id,
  );
  flush();
  persist();
  boardList();
  return { ok: true };
});
app.get("/api/settings", () => settings);
app.put("/api/settings", (r) => {
  const v = settingsSchema.parse(r.body);
  get(v.activeBoardId);
  if (v.kiosk.pinned) get(v.kiosk.pinned.boardId);
  v.kiosk.tour.steps.forEach((s) => get(s.boardId));
  settings = v;
  persist();
  return settings;
});
const assetDir = (b: string) => join(dir, "assets", id.parse(b));
app.post("/api/assets", async (r) => {
  const b = get(z.object({ boardId: id }).parse(r.query).boardId);
  const file = await r.file();
  if (!file) throw error("Image required");
  const raw = await file.toBuffer();
  const bmp = decodeBmp(raw);
  const pipeline = bmp
    ? sharp(bmp.rgb, { raw: bmp.raw })
    : sharp(raw, { limitInputPixels: 45000000 });
  const meta = await pipeline.metadata().catch(() => {
    throw error("Unsupported image", 415);
  });
  if (!bmp && !["png", "jpeg", "gif", "webp"].includes(meta.format || ""))
    throw error("Unsupported image", 415);
  const gif = meta.format === "gif" && (meta.pages || 0) > 1;
  const out = gif
    ? raw
    : await pipeline
        .rotate()
        .resize({
          width: 2560,
          height: 2560,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: 82 })
        .toBuffer();
  const info = await sharp(out).metadata();
  const key = uid(),
    folder = assetDir(b.id);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, key + ".orig"), raw);
  writeFileSync(join(folder, key + (gif ? ".gif" : ".webp")), out);
  db.prepare("INSERT INTO assets VALUES(?,?,?,?,?,?,?,NULL)").run(
    key,
    b.id,
    gif ? "image/gif" : "image/webp",
    info.width,
    info.pageHeight || info.height,
    out.length,
    Date.now(),
  );
  return { assetId: key, w: info.width, h: info.pageHeight || info.height };
});
app.get("/assets/:boardId/:assetId", (r, res) => {
  const { boardId, assetId } = params(r);
  id.parse(boardId);
  id.parse(assetId);
  const row = db
    .prepare("SELECT mime FROM assets WHERE id=? AND board_id=?")
    .get(assetId, boardId) as { mime: string } | undefined;
  if (!row) throw error("Image not found", 404);
  const orig = (r.query as { original?: string }).original === "1";
  const bytes = readFileSync(
    join(
      assetDir(boardId),
      assetId + (orig ? ".orig" : row.mime === "image/gif" ? ".gif" : ".webp"),
    ),
  );
  const mime = orig
    ? bytes[0] === 0xff
      ? "image/jpeg"
      : bytes[0] === 0x89
        ? "image/png"
        : bytes.toString("ascii", 0, 2) === "BM"
          ? "image/bmp"
          : bytes.toString("ascii", 0, 3) === "GIF"
            ? "image/gif"
            : "image/webp"
    : row.mime;
  return res
    .header("Cache-Control", "public, max-age=31536000, immutable")
    .type(mime)
    .send(bytes);
});
const snapshots = db.prepare("INSERT INTO snapshots VALUES(?,?,?,?)");
function snapshot() {
  for (const b of boards.values()) {
    const last = db
      .prepare(
        "SELECT doc_json FROM snapshots WHERE board_id=? ORDER BY created_at DESC LIMIT 1",
      )
      .get(b.id) as { doc_json: string } | undefined;
    const json = JSON.stringify(b);
    if (json !== last?.doc_json) {
      snapshots.run(uid(), b.id, Date.now(), json);
      db.prepare(
        "DELETE FROM snapshots WHERE board_id=? AND id NOT IN (SELECT id FROM snapshots WHERE board_id=? ORDER BY created_at DESC LIMIT 48)",
      ).run(b.id, b.id);
    }
  }
}
setInterval(snapshot, 900000).unref();
app.get("/api/boards/:id/snapshots", (r) =>
  db
    .prepare(
      "SELECT id,created_at FROM snapshots WHERE board_id=? ORDER BY created_at DESC",
    )
    .all(params(r).id),
);
app.post("/api/boards/:id/snapshots/:sid/restore", (r) => {
  const b = get(params(r).id);
  const row = db
    .prepare("SELECT doc_json FROM snapshots WHERE id=? AND board_id=?")
    .get(params(r).sid, b.id) as { doc_json: string } | undefined;
  if (!row) throw error("Snapshot not found", 404);
  const restored = {
    ...boardSchema.parse(JSON.parse(row.doc_json)),
    rev: b.rev + 1,
    updatedAt: Date.now(),
  };
  save(restored);
  broadcast({ t: "snapshot", board: restored }, (p) => p.board === b.id);
  boardList();
  return restored;
});
const series = registerSeries(app, db, editor, read);
function sources() {
  series.setHttpSources(
    [...boards.values()].flatMap((b) =>
      b.items.flatMap((i) =>
        i.type === "chart" ? i.config.series.map((s) => s.source) : [],
      ),
    ),
  );
}
sources();
type Peer = {
  socket: WebSocket;
  role: "editor" | "display";
  clientId: string;
  name: string;
  board: string;
  preview?: boolean;
  screen?: { w: number; h: number; dpr: number };
  keys: Set<string>;
  last: number;
  seen: number;
};
const peers = new Set<Peer>();
let leader: Peer | undefined;
const send = (s: WebSocket, m: unknown) => {
  if (s.readyState === 1) s.send(JSON.stringify(m));
};
function broadcast(m: unknown, match: (p: Peer) => boolean = () => true) {
  for (const p of peers) if (match(p)) send(p.socket, m);
}
series.subscribe((key, points) =>
  broadcast({ t: "series", key, points }, (p) => p.keys.has(key)),
);
const weather = startWeather(() => settings, broadcast);
const displays = () =>
  [...peers]
    .filter((p) => p.role === "display" && !p.preview)
    .map((p) => ({ id: p.clientId, screen: p.screen }));
const leaderInfo = () =>
  leader ? { id: leader.clientId, name: leader.name } : null;
function boardList() {
  broadcast({ t: "boards", boards: list() });
  sources();
}
const screen = z.object({
  w: num.positive().max(32768),
  h: num.positive().max(32768),
  dpr: num.positive().max(16),
});
const frames = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("hello"),
    v: z.literal(1),
    role: z.enum(["editor", "display"]),
    clientId: id,
    name: z.string().max(60).optional(),
    revs: z.record(z.string(), num).optional(),
    screen: screen.optional(),
    preview: z.boolean().optional(),
  }),
  z.object({
    t: z.literal("op"),
    boardId: id,
    opId: id,
    ops: z.array(opSchema).min(1).max(4000),
  }),
  z.object({
    t: z.literal("eph"),
    boardId: id,
    kind: z.enum(["camera", "drag", "stroke"]),
    data: z.unknown(),
  }),
  z.object({
    t: z.literal("ctl"),
    action: z.enum([
      "setMode",
      "switchBoard",
      "pinCamera",
      "takeOver",
      "reloadKiosk",
    ]),
    boardId: id.optional(),
    camera: cameraSchema.optional(),
    mode: z.enum(["pinned", "follow", "tour"]).optional(),
  }),
  z.object({ t: z.literal("sub"), boardId: id }),
  z.object({ t: z.literal("screen"), screen }),
  z.object({
    t: z.literal("series.sub"),
    keys: z.array(z.string().max(128)).max(256),
  }),
  z.object({
    t: z.literal("series.unsub"),
    keys: z.array(z.string().max(128)).max(256),
  }),
]);
const recent = new Map<
  string,
  {
    t: string;
    boardId: string;
    rev: number;
    opId: string;
    by: string;
    ops: z.infer<typeof opSchema>[];
  }
>();
app.get("/ws", { websocket: true }, (socket, r) => {
  let p: Peer | undefined,
    violations = 0;
  const timeout = setTimeout(() => {
    if (!p) socket.close();
  }, 5000);
  socket.on("pong", () => {
    if (p) p.seen = Date.now();
  });
  socket.on("message", (raw) => {
    let opId: string | undefined;
    try {
      const m = frames.parse(JSON.parse(raw.toString()));
      if (m.t === "hello") {
        if (p) throw error("Role already assigned");
        if (m.role === "editor" ? !editor(r) : !read(r)) {
          socket.close(1008, "Authentication required");
          return;
        }
        const board =
          m.role === "display" && settings.kiosk.mode === "pinned"
            ? settings.kiosk.pinned?.boardId || settings.activeBoardId
            : settings.activeBoardId;
        p = {
          role: m.role,
          preview: m.preview,
          socket,
          board,
          clientId: m.clientId,
          name: m.name || "Editor",
          screen: m.screen,
          keys: new Set(),
          seen: Date.now(),
          last: 0,
        };
        peers.add(p);
        if (!leader && p.role === "editor") leader = p;
        send(socket, {
          t: "welcome",
          boardId: board,
          serverVersion: "1.0.0",
          serverTime: Date.now(),
          settings,
          boards: list(),
          leader: leaderInfo(),
          displays: displays(),
        });
        const latestWeather = weather();
        if (latestWeather) send(socket, latestWeather);
        const known = new Set([board, ...Object.keys(m.revs || {})]);
        for (const key of known) {
          const cached = boards.get(key);
          if (cached && m.revs?.[key] !== cached.rev)
            send(socket, { t: "snapshot", board: cached });
        }
        broadcast({ t: "kiosk", displays: displays() });
        return;
      }
      if (!p) throw error("Hello required");
      p.seen = Date.now();
      if (m.t === "op") opId = m.opId;
      if (
        ["op", "eph", "ctl"].includes(m.t) &&
        (p.role !== "editor" || !editor(r))
      ) {
        if (++violations >= 5) socket.close(1008, "Read only");
        throw error("Display is read only");
      }
      if (m.t === "sub") {
        p.board = get(m.boardId).id;
        send(socket, { t: "snapshot", board: get(p.board) });
        return;
      }
      if (m.t === "screen") {
        p.screen = m.screen;
        broadcast({ t: "kiosk", displays: displays() });
        return;
      }
      if (m.t === "series.sub" || m.t === "series.unsub") {
        for (const k of m.keys)
          if (m.t === "series.unsub") p.keys.delete(k);
          else if (p.keys.size < 256) p.keys.add(k);
        return;
      }
      if (m.t === "ctl") {
        if (m.action === "takeOver") {
          leader = p;
          broadcast({ t: "leader", leader: leaderInfo() });
          return;
        }
        if (m.action === "reloadKiosk") {
          broadcast({ t: "reload" }, (c) => c.role === "display");
          return;
        }
        if (p !== leader) throw error("Take over the kiosk first");
        if (m.action === "switchBoard" && m.boardId)
          settings.activeBoardId = get(m.boardId).id;
        if (m.action === "pinCamera" && m.boardId && m.camera) {
          settings.kiosk.pinned = {
            boardId: get(m.boardId).id,
            camera: m.camera,
          };
          settings.kiosk.mode = "pinned";
        }
        if (m.action === "setMode" && m.mode) {
          if (m.mode === "pinned" && !settings.kiosk.pinned)
            throw error("Pin a view first");
          settings.kiosk.mode = m.mode;
        }
        persist();
        return;
      }
      if (m.t === "eph") {
        if (p !== leader || Date.now() - p.last < 27) return;
        p.last = Date.now();
        const data = (
          m.kind === "camera"
            ? cameraSchema
            : m.kind === "stroke"
              ? strokeDelta
              : z.object({
                  id,
                  x: num,
                  y: num,
                  w: num.positive().optional(),
                  h: num.positive().optional(),
                })
        ).parse(m.data);
        broadcast(
          { ...m, data },
          (c) =>
            c !== p &&
            c.board === m.boardId &&
            c.socket.bufferedAmount < 262144,
        );
        return;
      }
      if (m.t === "op") {
        const prev = recent.get(m.opId);
        if (prev) {
          send(socket, prev);
          return;
        }
        if (p !== leader && m.ops.some((o) => o.k === "camera.set"))
          throw error("Only the leader can commit camera changes");
        const b = get(m.boardId),
          next = reduce(b, m.ops).board;
        next.rev = b.rev + 1;
        next.updatedAt = Date.now();
        save(next);
        const ack = {
          t: "ops",
          boardId: b.id,
          rev: next.rev,
          opId: m.opId,
          by: p.clientId,
          ops: m.ops,
        };
        recent.set(m.opId, ack);
        if (recent.size > 500) recent.delete(recent.keys().next().value!);
        broadcast(ack, (c) => c === p || c.board === b.id);
        if (b.items.length !== next.items.length || b.name !== next.name)
          boardList();
        else if (
          m.ops.some((op) => op.k === "item.patch" && "config" in op.patch)
        )
          sources();
      }
    } catch (e) {
      send(socket, {
        t: "reject",
        opId,
        reason: e instanceof Error ? e.message : "Invalid message",
      });
    }
  });
  socket.on("close", () => {
    clearTimeout(timeout);
    if (p) peers.delete(p);
    if (leader === p) {
      leader = [...peers].find((c) => c.role === "editor");
      broadcast({ t: "leader", leader: leaderInfo() });
    }
    broadcast({ t: "kiosk", displays: displays() });
  });
});
setInterval(() => {
  for (const p of peers) {
    if (Date.now() - p.seen > 45000) p.socket.terminate();
    else p.socket.ping();
  }
}, 15000).unref();
app.get("/api/qr.svg", async (_r, res) =>
  res
    .type("image/svg+xml")
    .send(
      await QRCode.toString(
        "http://" + hostname() + ".local:" + (process.env.PORT || 8080),
        { type: "svg" },
      ),
    ),
);
app.get("/api/export", (_r, res) => {
  const files: Record<string, Uint8Array> = {
    "boards.json": strToU8(JSON.stringify([...boards.values()])),
    "settings.json": strToU8(JSON.stringify(settings)),
    "assets.json": strToU8(
      JSON.stringify(db.prepare("SELECT * FROM assets").all()),
    ),
  };
  for (const b of readdirSync(join(dir, "assets")))
    for (const f of readdirSync(assetDir(b)))
      files["assets/" + b + "/" + f] = readFileSync(join(assetDir(b), f));
  return res
    .header("Content-Disposition", 'attachment; filename="rpi-board.zip"')
    .type("application/zip")
    .send(Buffer.from(zipSync(files)));
});
app.post("/api/import", async (r) => {
  const file = await r.file({ limits: { fileSize: 160 * 1024 * 1024 } });
  if (!file) throw error("Choose an exported ZIP");
  let size = 0;
  const files = unzipSync(await file.toBuffer(), {
    filter: (f) => {
      size += f.originalSize;
      if (size > 160 * 1024 * 1024) throw error("Archive too large");
      return true;
    },
  });
  const incoming = z
    .array(boardSchema)
    .min(1)
    .max(500)
    .parse(JSON.parse(strFromU8(files["boards.json"])));
  const config = settingsSchema.parse(
    JSON.parse(strFromU8(files["settings.json"])),
  );
  if (!incoming.some((b) => b.id === config.activeBoardId))
    throw error("Missing active board");
  const assets = z
    .array(
      z.object({
        id,
        board_id: id,
        mime: z.enum(["image/webp", "image/gif"]),
        w: num,
        h: num,
        bytes: num,
        created_at: num,
      }),
    )
    .parse(JSON.parse(strFromU8(files["assets.json"])));
  for (const a of assets) {
    const stem = "assets/" + a.board_id + "/" + a.id;
    if (
      !files[stem + ".orig"] ||
      !files[stem + (a.mime === "image/gif" ? ".gif" : ".webp")]
    )
      throw error("Missing image");
  }
  snapshot();
  for (const a of assets) {
    const stem = "assets/" + a.board_id + "/" + a.id;
    mkdirSync(assetDir(a.board_id), { recursive: true });
    for (const ext of [".orig", a.mime === "image/gif" ? ".gif" : ".webp"])
      writeFileSync(join(dir, stem + ext), files[stem + ext]);
  }
  db.transaction(() => {
    db.exec("DELETE FROM assets;DELETE FROM boards");
    for (const a of assets)
      db.prepare("INSERT INTO assets VALUES(?,?,?,?,?,?,?,NULL)").run(
        a.id,
        a.board_id,
        a.mime,
        a.w,
        a.h,
        a.bytes,
        a.created_at,
      );
    boards.clear();
    incoming.forEach(save);
    flush();
    settings = config;
    persist();
  })();
  boardList();
  for (const p of peers) {
    p.board = settings.activeBoardId;
    send(p.socket, { t: "snapshot", board: get(p.board) });
  }
  return { ok: true };
});
setInterval(() => {
  const refs = new Set(
    [...boards.values()].flatMap((b) =>
      b.items.flatMap((i) => (i.type === "image" ? [i.assetId] : [])),
    ),
  );
  for (const a of db.prepare("SELECT * FROM assets").all() as {
    id: string;
    board_id: string;
    orphan_since: number | null;
  }[]) {
    if (refs.has(a.id) || !a.orphan_since) {
      db.prepare("UPDATE assets SET orphan_since=? WHERE id=?").run(
        refs.has(a.id) ? null : Date.now(),
        a.id,
      );
      continue;
    }
    if (Date.now() - a.orphan_since > 86400000) {
      for (const e of [".gif", ".webp", ".orig"]) {
        const path = join(assetDir(a.board_id), a.id + e);
        if (existsSync(path)) unlinkSync(path);
      }
      db.prepare("DELETE FROM assets WHERE id=?").run(a.id);
    }
  }
}, 86400000).unref();
await app.register(statics, {
  root: resolve("apps/web/dist"),
  wildcard: false,
});
app.get("/view", (_r, res) => res.sendFile("view.html"));
for (const sig of ["SIGTERM", "SIGINT"])
  process.on(sig, () => {
    weather.close();
    flush();
    for (const p of peers) p.socket.terminate();
    void app.close().then(() => {
      db.close();
      process.exit(0);
    });
  });
await app.listen({
  port: Number(process.env.PORT || 8080),
  host: process.env.HOST || "0.0.0.0",
});
console.log(
  "RPi Board ready at http://localhost:" + (process.env.PORT || 8080),
);
