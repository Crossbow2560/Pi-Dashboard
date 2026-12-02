import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import WebSocket from "ws";
import { newItem, uid, type Board } from "../packages/shared/model";
test("crash recovery preserves committed batches and reconnect sends stale clients a snapshot", async ({
  playwright,
}) => {
  const dir = await mkdtemp(join(tmpdir(), "rpiboard-recovery-"));
  const launch = () =>
    spawn(process.execPath, ["apps/server/dist/index.js"], {
      env: { ...process.env, DATA_DIR: dir, HOST: "127.0.0.1", PORT: "18129" },
      stdio: "ignore",
    });
  let server = launch(),
    exit = once(server, "exit");
  const url = "http://127.0.0.1:18129",
    api = await playwright.request.newContext({ baseURL: url });
  const ready = () =>
    expect
      .poll(async () => (await api.get("/api/health").catch(() => null))?.ok())
      .toBe(true);
  let socket: WebSocket | undefined;
  try {
    await ready();
    expect(
      (
        await api.post("/api/auth/setup", { data: { password: uid() + uid() } })
      ).ok(),
    ).toBe(true);
    const session = (await api.storageState()).cookies
      .map((c) => c.name + "=" + c.value)
      .join("; ");
    const boardId = (await (await api.get("/api/boards")).json())[0].id,
      clientId = uid();
    async function open(rev: number) {
      const ws = new WebSocket("ws://127.0.0.1:18129/ws", {
        headers: { Cookie: session, Origin: url },
      });
      await once(ws, "open");
      const snapshot = new Promise<Board>((resolve, reject) => {
        const timeout = setTimeout(() => reject(Error("No snapshot")), 5000);
        const listener = (raw: Buffer) => {
          const m = JSON.parse(raw.toString());
          if (m.t === "snapshot") {
            clearTimeout(timeout);
            ws.off("message", listener);
            resolve(m.board);
          }
        };
        ws.on("message", listener);
      });
      ws.send(
        JSON.stringify({
          t: "hello",
          v: 1,
          role: "editor",
          clientId,
          revs: { [boardId]: rev },
        }),
      );
      return { ws, board: await snapshot };
    }
    socket = (await open(-1)).ws;
    const item = newItem("note", 10, 10);
    async function batch(ops: unknown[]) {
      const opId = uid();
      const ws = socket!;
      const ack = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {ws.off("message", receive); reject(Error("Missing operation acknowledgement"))}, 5000);
        function receive(raw: Buffer) {
          const frame = JSON.parse(raw.toString());
          if (frame.opId !== opId) return;
          ws.off("message", receive);
          clearTimeout(timer);
          resolve(frame.t);
        }
        ws.on("message", receive);
      });
      ws.send(JSON.stringify({t:"op",opId,boardId,ops}));
      expect(await ack).toBe("ops");
    }
    await batch([{ k: "item.add", item }]);
    await delay(400);
    await batch([{ k: "item.patch", id: item.id, patch: { x: 79 } }]);
    await delay(100);
    server.kill("SIGKILL");
    await exit;
    socket.terminate();
    const db = new Database(join(dir, "board.db"), { readonly: true });
    expect(db.pragma("quick_check", { simple: true })).toBe("ok");
    db.close();
    server = launch();
    exit = once(server, "exit");
    await ready();
    const resumed = await open(0);
    socket = resumed.ws;
    const restored = resumed.board.items.find((i) => i.id === item.id);
    expect(restored).toBeDefined();
    expect([10, 79]).toContain(restored?.x);
    for (let n = 0; n < 5; n++)
      expect(
        (
          await api.post("/api/auth/login", {
            data: { password: "incorrect-test-password" },
          })
        ).status(),
      ).toBe(401);
    expect(
      (
        await api.post("/api/auth/login", {
          data: { password: "incorrect-test-password" },
        })
      ).status(),
    ).toBe(429);
  } finally {
    socket?.terminate();
    if (server.exitCode === null && server.signalCode === null)
      server.kill("SIGTERM");
    await exit;
    await api.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
