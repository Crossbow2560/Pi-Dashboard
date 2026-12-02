import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";
import { uid, newItem } from "../packages/shared/model";

async function freePort() {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  if (!address || typeof address === "string")
    throw Error("Unable to allocate test port");
  await new Promise<void>((resolve, reject) =>
    reservation.close((err) => (err ? reject(err) : resolve())),
  );
  return address.port;
}

test("one-hour kiosk heap budget at 20 edits per minute", async ({
  browser,
  playwright,
}, info) => {
  test.skip(
    !process.env.RPI_SOAK,
    "Set RPI_SOAK=1 to run the one-hour acceptance test",
  );
  const minutes = Number(process.env.RPI_SOAK_MINUTES ?? 60);
  expect(minutes).toBeGreaterThan(0);
  test.setTimeout((minutes + 3) * 60000);
  const port = await freePort();
  const url = "http://127.0.0.1:" + port;
  const data = await mkdtemp(join(tmpdir(), "rpi-board-soak-"));
  const server = spawn(process.execPath, ["apps/server/dist/index.js"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: data,
      NODE_ENV: "test",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let errors = "";
  server.stderr.on("data", (chunk: Buffer) => {
    errors = (errors + chunk).slice(-3000);
  });
  const finished = once(server, "exit");
  const api = await playwright.request.newContext({ baseURL: url });
  const display = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
  });
  let socket: WebSocket | undefined;
  try {
    await expect
      .poll(
        async () => {
          if (server.exitCode !== null)
            throw Error(errors || "Test server exited");
          return (
            (await api.get("/api/health").catch(() => null))?.ok() ?? false
          );
        },
        { timeout: 15000 },
      )
      .toBe(true);
    const setup = await api.post("/api/auth/setup", {
      data: { password: uid() + uid() },
    });
    expect(setup.ok()).toBe(true);
    const cookies = (await api.storageState()).cookies
      .map((c) => c.name + "=" + c.value)
      .join("; ");
    const current = (await (await api.get("/api/boards")).json())[0]
      .id as string;
    const page = await display.newPage();
    await page.goto(url + "/view");
    await expect(page.locator(".kiosk-board")).toBeVisible();
    const editor = new WebSocket(url.replace("http:", "ws:") + "/ws", {
      headers: { Cookie: cookies, Origin: url },
    });
    socket = editor;
    await once(editor, "open");
    const hello = once(editor, "message");
    editor.send(
      JSON.stringify({ t: "hello", v: 1, role: "editor", clientId: uid() }),
    );
    await hello;
    async function commit(op: unknown) {
      const opId = uid();
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timeout);
          editor.off("message", onMessage);
        };
        const onMessage = (raw: Buffer) => {
          const frame = JSON.parse(raw.toString());
          if (frame.opId !== opId) return;
          cleanup();
          if (frame.t === "ops") resolve();
          else reject(Error(frame.reason || "Unexpected operation echo"));
        };
        const timeout = setTimeout(() => {
          cleanup();
          reject(Error("Operation echo timed out"));
        }, 8000);
        editor.on("message", onMessage);
        editor.send(
          JSON.stringify({ t: "op", opId, boardId: current, ops: [op] }),
        );
      });
    }
    const note = { ...newItem("note", 50, 50), text: "Starting soak" };
    await commit({ k: "item.add", item: note });
    await expect(
      page.getByText("Starting soak", { exact: true }),
    ).toBeVisible();
    const cdp = await display.newCDPSession(page);
    async function heap() {
      await cdp.send("HeapProfiler.collectGarbage");
      return (await cdp.send("Runtime.getHeapUsage")).usedSize;
    }
    for (let i = 0; i < 12; i++)
      await commit({
        k: "item.patch",
        id: note.id,
        patch: { text: "Warmup " + i },
      });
    await expect(page.getByText("Warmup 11", { exact: true })).toBeVisible();
    const initialBytes = await heap();
    const started = Date.now(),
      count = Math.max(1, Math.round(minutes * 20));
    for (let n = 1; n <= count; n++) {
      await delay(Math.max(0, started + n * 3000 - Date.now()));
      await commit({
        k: "item.patch",
        id: note.id,
        patch: { text: "Sequence " + n },
      });
    }
    await expect(
      page.getByText("Sequence " + count, { exact: true }),
    ).toBeVisible();
    const finalBytes = await heap(),
      growth = (finalBytes - initialBytes) / initialBytes;
    await info.attach("kiosk-heap", {
      contentType: "application/json",
      body: JSON.stringify(
        {
          edits: count,
          elapsedSeconds: (Date.now() - started) / 1000,
          initialBytes,
          finalBytes,
          growth,
        },
        null,
        2,
      ),
    });
    expect(growth).toBeLessThan(0.2);
  } finally {
    socket?.terminate();
    await display.close();
    await api.dispose();
    if (server.exitCode === null) server.kill("SIGTERM");
    await finished;
    await rm(data, { recursive: true, force: true });
  }
});
