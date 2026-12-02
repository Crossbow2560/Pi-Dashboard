import { createHash, randomBytes } from "node:crypto";
import { readFileSync, statfsSync } from "node:fs";
import { cpus, totalmem, freemem, uptime } from "node:os";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  httpSourceSchema,
  keyFor,
  seriesKey,
  type Point,
  type Source,
} from "../../packages/shared/chart.js";

type Permission = (request: FastifyRequest) => boolean;
type Listener = (key: string, points: Point[]) => void;
const minute = 60000,
  day = 86400000;
const stamp = z.number().int().nonnegative().max(8640000000000000);
const point = z.object({ value: z.number().finite(), ts: stamp });
const payload = z.union([
  point.partial({ ts: true }),
  z.object({ points: z.array(point).min(1).max(1000) }),
]);
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

export function extractNumber(data: unknown, path: string): number {
  let current = data;
  for (const part of path
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .filter(Boolean)) {
    if (
      !current ||
      typeof current !== "object" ||
      !Object.hasOwn(current, part)
    )
      throw Error("JSON path did not match");
    current = (current as Record<string, unknown>)[part];
  }
  if (typeof current !== "number" || !Number.isFinite(current))
    throw Error("Expected a finite JSON number");
  return current;
}
async function readSource(
  source: z.infer<typeof httpSourceSchema>,
): Promise<number> {
  const ctrl = new AbortController(),
    timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(source.url, {
      headers: source.headers,
      signal: ctrl.signal,
      redirect: "error",
    });
    if (!res.ok || !res.body) throw Error("HTTP " + res.status);
    const reader = res.body.getReader(),
      chunks: Buffer[] = [];
    let length = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.length;
      if (length > 1048576) {
        await reader.cancel();
        throw Error("Response exceeds 1 MB");
      }
      chunks.push(Buffer.from(chunk.value));
    }
    return extractNumber(
      JSON.parse(Buffer.concat(chunks).toString("utf8")),
      source.path,
    );
  } finally {
    ctrl.abort();
    clearTimeout(timer);
  }
}
function read(path: string) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
function cpuTimes() {
  let idle = 0,
    total = 0;
  for (const cpu of cpus()) {
    idle += cpu.times.idle;
    total += Object.values(cpu.times).reduce((a, b) => a + b, 0);
  }
  return { idle, total };
}
function netBytes() {
  let rx = 0,
    tx = 0,
    count = 0;
  for (const line of read("/proc/net/dev").split("\n")) {
    const m = line.match(/^\s*([^:]+):\s*(.*)$/);
    if (!m || m[1].trim() === "lo") continue;
    const cols = m[2].trim().split(/\s+/).map(Number);
    rx += cols[0];
    tx += cols[8];
    count++;
  }
  return count ? { rx, tx } : null;
}
export function registerSeries(
  app: FastifyInstance,
  db: Database.Database,
  isEditor: Permission,
  canRead: Permission,
) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS series(key TEXT NOT NULL,ts INTEGER NOT NULL,value REAL NOT NULL);
    CREATE INDEX IF NOT EXISTS series_by_time ON series(key,ts);
    CREATE TABLE IF NOT EXISTS series_1m(key TEXT NOT NULL,ts INTEGER NOT NULL,avg REAL,min REAL,max REAL);
    CREATE INDEX IF NOT EXISTS series_min_by_time ON series_1m(key,ts);
    CREATE TABLE IF NOT EXISTS tokens(id TEXT PRIMARY KEY,name TEXT NOT NULL,hash TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL,last_used_at INTEGER);`);
  const insert = db.prepare("INSERT INTO series(key,ts,value) VALUES(?,?,?)");
  const listeners = new Set<Listener>();
  const persist = db.transaction((key: string, points: Point[]) => {
    for (const p of points) insert.run(key, p.ts, p.value);
  });
  function record(key: string, points: Point[]) {
    persist(key, points);
    for (const listener of listeners) listener(key, points);
  }
  let cpu = cpuTimes(),
    net = netBytes(),
    sampled = Date.now();
  const dbPath = db.name === ":memory:" ? "." : db.name;
  function collect() {
    const now = Date.now(),
      nextCpu = cpuTimes(),
      nextNet = netBytes(),
      elapsed = (now - sampled) / 1000;
    const metrics: Record<string, number> = {
      "pi.uptime": uptime(),
      "pi.mem_used": 100 * (1 - freemem() / totalmem()),
    };
    const memory = read("/proc/meminfo"),
      total = Number(memory.match(/MemTotal:\s+(\d+)/)?.[1]),
      available = Number(memory.match(/MemAvailable:\s+(\d+)/)?.[1]);
    if (total && available)
      metrics["pi.mem_used"] = 100 * (1 - available / total);
    if (nextCpu.total > cpu.total)
      metrics["pi.cpu_load"] =
        100 * (1 - (nextCpu.idle - cpu.idle) / (nextCpu.total - cpu.total));
    if (net && nextNet && elapsed > 0) {
      metrics["pi.net_rx"] = Math.max(0, nextNet.rx - net.rx) / elapsed;
      metrics["pi.net_tx"] = Math.max(0, nextNet.tx - net.tx) / elapsed;
    }
    const temp = read("/sys/class/thermal/thermal_zone0/temp").trim();
    if (temp) metrics["pi.cpu_temp"] = Number(temp) / 1000;
    const wifi = read("/proc/net/wireless").match(
      /:\s+[\da-f]+\s+[\d.]+\s+(-?[\d.]+)/i,
    );
    if (wifi) metrics["pi.wifi_rssi"] = parseFloat(wifi[1]);
    try {
      const disk = statfsSync(dbPath);
      metrics["pi.disk_used"] = 100 * (1 - disk.bavail / disk.blocks);
    } catch {
      /* No filesystem metrics available. */
    }
    cpu = nextCpu;
    net = nextNet;
    sampled = now;
    for (const [key, value] of Object.entries(metrics))
      if (Number.isFinite(value)) record(key, [{ ts: now, value }]);
  }
  const sweep = db.transaction(() => {
    const cutoff = Math.floor((Date.now() - 2 * day) / minute) * minute;
    db.prepare(
      "INSERT INTO series_1m SELECT key,ts/60000*60000,AVG(value),MIN(value),MAX(value) FROM series WHERE ts<? GROUP BY key,ts/60000",
    ).run(cutoff);
    db.prepare("DELETE FROM series WHERE ts<?").run(cutoff);
    db.prepare("DELETE FROM series_1m WHERE ts<?").run(Date.now() - 30 * day);
  });
  const collectTimer = setInterval(collect, 10000),
    sweepTimer = setInterval(sweep, day);
  collect();
  sweep();
  const pollers = new Map<
    string,
    { timer: ReturnType<typeof setInterval>; misses: number }
  >();
  function setHttpSources(sources: Source[]) {
    const active = new Set(sources.map(keyFor));
    for (const [key, state] of pollers)
      if (!active.has(key)) {
        clearInterval(state.timer);
        pollers.delete(key);
      }
    for (const source of sources) {
      if (source.kind !== "http") continue;
      const key = keyFor(source);
      if (pollers.has(key)) continue;
      async function poll() {
        if (source.kind !== "http") return;
        const state = pollers.get(key);
        if (!state) return;
        try {
          app.log.debug({ key }, "Polling HTTP source");
          const value = await readSource(source);
          if (pollers.get(key) !== state) return;
          record(key, [{ ts: Date.now(), value }]);
          state.misses = 0;
        } catch {
          state.misses++;
        }
      }
      pollers.set(key, {
        timer: setInterval(() => void poll(), source.intervalSec * 1000),
        misses: 0,
      });
      void poll();
    }
  }
  app.addHook("onClose", async () => {
    clearInterval(collectTimer);
    clearInterval(sweepTimer);
    setHttpSources([]);
    listeners.clear();
  });
  app.get("/api/series", (req, r) => {
    if (!canRead(req)) return r.code(401).send({ error: "Sign in required" });
    return {
      keys: (
        db
          .prepare(
            "SELECT key FROM series UNION SELECT key FROM series_1m ORDER BY key",
          )
          .all() as { key: string }[]
      ).map((row) => row.key),
    };
  });
  app.get<{ Params: { key: string } }>("/api/series/:key", (req, r) => {
    if (!canRead(req)) return r.code(401).send({ error: "Sign in required" });
    const q = z
      .object({
        from: z.coerce
          .number()
          .int()
          .nonnegative()
          .default(Date.now() - 3600000),
        to: z.coerce.number().int().nonnegative().default(Date.now()),
        points: z.coerce.number().int().min(1).max(4000).default(600),
      })
      .safeParse(req.query);
    if (
      !q.success ||
      q.data.to < q.data.from ||
      !seriesKey.safeParse(req.params.key).success
    )
      return r.code(400).send({ error: "Invalid series range" });
    const { from, to, points } = q.data,
      key = req.params.key;
    const bucket = Math.max(1, Math.ceil((to - from + 1) / points));
    const rows = db
      .prepare(
        `SELECT min(ts) AS ts,avg(value) AS value FROM (
      SELECT ts,value FROM series WHERE key=? AND ts BETWEEN ? AND ?
      UNION ALL SELECT ts,avg AS value FROM series_1m WHERE key=? AND ts BETWEEN ? AND ?
    ) GROUP BY CAST((ts-?)/? AS INTEGER) ORDER BY ts`,
      )
      .all(key, from, to, key, from, to, from, bucket);
    return { key, points: rows, stale: (pollers.get(key)?.misses ?? 0) >= 3 };
  });
  app.post<{ Params: { key: string } }>("/api/series/:key", (req, r) => {
    const bearer = req.headers.authorization?.match(
      /^Bearer ([A-Za-z0-9_-]{40,128})$/,
    )?.[1];
    const token =
      bearer &&
      (db.prepare("SELECT id FROM tokens WHERE hash=?").get(hash(bearer)) as
        { id: string } | undefined);
    if (!token)
      return r.code(401).send({ error: "Valid series token required" });
    const p = payload.safeParse(req.body),
      key = req.params.key;
    if (
      !seriesKey.safeParse(key).success ||
      /^(pi|http)\./.test(key) ||
      !p.success
    )
      return r.code(400).send({ error: "Invalid series key or points" });
    const points =
      "points" in p.data
        ? p.data.points
        : [{ ts: p.data.ts ?? Date.now(), value: p.data.value }];
    record(key, points);
    db.prepare("UPDATE tokens SET last_used_at=? WHERE id=?").run(
      Date.now(),
      token.id,
    );
    return { count: points.length };
  });
  app.get("/api/tokens", (req, r) =>
    !isEditor(req)
      ? r.code(403).send({ error: "Editor required" })
      : {
          tokens: db
            .prepare(
              "SELECT id,name,created_at,last_used_at FROM tokens ORDER BY created_at DESC",
            )
            .all(),
        },
  );
  app.post("/api/tokens", (req, r) => {
    if (!isEditor(req)) return r.code(403).send({ error: "Editor required" });
    const body = z
      .object({ name: z.string().trim().min(1).max(60) })
      .safeParse(req.body);
    if (!body.success) return r.code(400).send({ error: "Name required" });
    const id = randomBytes(6).toString("hex"),
      token = randomBytes(32).toString("base64url");
    db.prepare(
      "INSERT INTO tokens(id,name,hash,created_at) VALUES(?,?,?,?)",
    ).run(id, body.data.name, hash(token), Date.now());
    return r
      .code(201)
      .header("Cache-Control", "no-store")
      .send({ id, name: body.data.name, token });
  });
  app.delete<{ Params: { id: string } }>("/api/tokens/:id", (req, r) => {
    if (!isEditor(req)) return r.code(403).send({ error: "Editor required" });
    return {
      deleted: db.prepare("DELETE FROM tokens WHERE id=?").run(req.params.id)
        .changes,
    };
  });
  app.post("/api/sources/test", async (req, r) => {
    if (!isEditor(req)) return r.code(403).send({ error: "Editor required" });
    const body = httpSourceSchema.safeParse(req.body);
    if (!body.success) return r.code(400).send({ error: "Invalid source" });
    try {
      app.log.debug("Testing HTTP source");
      return { value: await readSource(body.data) };
    } catch (error) {
      return r.code(422).send({
        error: error instanceof Error ? error.message : "Request failed",
      });
    }
  });
  return {
    setHttpSources,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
