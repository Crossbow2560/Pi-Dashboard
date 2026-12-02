import { expect, test, type APIRequestContext } from "@playwright/test";
import { uid, type Board } from "../packages/shared/model";
const password = "editor-integration-test";
async function signIn(request: APIRequestContext) {
  const { needsSetup } = await (await request.get("/api/auth/me")).json();
  expect(
    (
      await request.post("/api/auth/" + (needsSetup ? "setup" : "login"), {
        data: { password },
      })
    ).ok(),
  ).toBe(true);
}
test("editor and kiosk share notes, camera, ink, boards and history", async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page.request);
  const displayContext = await browser.newContext({
    baseURL,
    viewport: { width: 1920, height: 1080 },
  });
  const display = await displayContext.newPage();
  try {
    await page.setViewportSize({ width: 1000, height: 800 });
    await page.goto("/");
    await display.goto("/view");
    await expect(
      page.getByRole("button", { name: "Add Note", exact: true }),
    ).toBeVisible();
    await expect(display.locator(".kiosk-board")).toBeVisible();
    await page.getByRole("button", { name: "Add Note", exact: true }).click();
    const note = page.locator("textarea:focus");
    await note.fill("Bench sync check");
    await expect(
      display.getByText("Bench sync check", { exact: true }),
    ).toBeVisible({ timeout: 500 });
    await note.fill("Live note changed");
    await expect(
      display.getByText("Live note changed", { exact: true }),
    ).toBeVisible({ timeout: 300 });
    await note.press("Escape");
    await page.getByRole("button", { name: "Close inspector" }).click();
    const w = display.locator(".board-world");
    const previous = await w.getAttribute("style");
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect(w).not.toHaveAttribute("style", previous!);
    await page.waitForTimeout(850);
    const cfg = await (await page.request.get("/api/settings")).json();
    const board = (await (
      await page.request.get("/api/boards/" + cfg.activeBoardId)
    ).json()) as Board;
    const bounds = await display.locator(".board-canvas").boundingBox();
    const scale = Math.min(
      bounds!.width / board.camera.vw,
      bounds!.height / board.camera.vh,
    );
    await expect
      .poll(() =>
        w.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a),
      )
      .toBeCloseTo(scale, 3);
    const actualFrame = await page.locator(".kframe").evaluate((el) => ({
      w: parseFloat((el as HTMLElement).style.width),
      h: parseFloat((el as HTMLElement).style.height),
    }));
    const editorScale = await page.locator(".board-world").evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a);
    expect(actualFrame.w / editorScale).toBeCloseTo(bounds!.width / scale, 0);
    expect(actualFrame.h / editorScale).toBeCloseTo(bounds!.height / scale, 0);
    await page.getByRole("button", { name: "Live", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Pinned", exact: true }),
    ).toBeVisible();
    await page.waitForTimeout(500);
    const pinned = await w.getAttribute("style");
    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
    await page.waitForTimeout(800);
    expect(await w.getAttribute("style")).toEqual(pinned);
    await page.getByRole("button", { name: "Pinned", exact: true }).click();
    await page.getByRole("button", { name: "Pen (P)", exact: true }).click();
    const area = (await page.locator(".viewport").boundingBox())!;
    const inkBefore = board.strokes.length;
    await page.mouse.move(area.x + 50, area.y + 45);
    await page.mouse.down();
    await page.mouse.move(area.x + 120, area.y + 64, { steps: 8 });
    await page.mouse.up();
    const read = async () =>
      (await (
        await page.request.get("/api/boards/" + board.id)
      ).json()) as Board;
    await expect
      .poll(async () => (await read()).strokes.length)
      .toBe(inkBefore + 1);
    await page.keyboard.press("Control+z");
    await expect
      .poll(async () => (await read()).strokes.length)
      .toBe(inkBefore);
    await page.keyboard.press("Control+Shift+z");
    await expect
      .poll(async () => (await read()).strokes.length)
      .toBe(inkBefore + 1);
    const second = await page.request.post("/api/boards", {
      data: { name: "Second canvas" },
    });
    expect(second.ok()).toBe(true);
    await page.getByRole("button", { name: board.name, exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Second canvas", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+Tab");
    await expect(display.locator(".kiosk-name")).toHaveText("Second canvas");
    await page.keyboard.press("Control+Shift+Tab");
    await expect(display.locator(".kiosk-name")).toHaveText(board.name);
  } finally {
    await displayContext.close();
  }
});
test("images upload, convert, survive reload, and reject invalid contents", async ({
  page,
}) => {
  await signIn(page.request);
  await page.goto("/");
  const cfg = await (await page.request.get("/api/settings")).json();
  const image = await (await page.request.get("/demo.webp")).body();
  const shape = { name: "photo.webp", mimeType: "image/webp", buffer: image };
  await page.locator("input[type=file][multiple]").setInputFiles(shape);
  const stored = page.locator('.rb-image-card img[src^="/assets/"]');
  await expect(stored.first()).toBeVisible();
  const src = await stored.first().getAttribute("src");
  await page.reload();
  await expect(stored.first()).toHaveAttribute("src", src!);
  const bad = await page.request.post(
    "/api/assets?boardId=" + cfg.activeBoardId,
    { multipart: { image: { ...shape, buffer: Buffer.from("not an image") } } },
  );
  expect(bad.status()).toBe(415);
});
test("display role rejects editor frames and HTTP writes", async ({ page }) => {
  await page.goto("/view");
  await expect(page.locator(".kiosk-board")).toBeVisible();
  const result = await page.evaluate(
    (clientId) =>
      new Promise<number>((ok) => {
        const socket = new WebSocket("ws://" + location.host + "/ws");
        socket.onopen = () =>
          socket.send(
            JSON.stringify({ t: "hello", role: "display", v: 1, clientId }),
          );
        socket.onmessage = (e) => {
          const m = JSON.parse(e.data);
          if (m.t === "welcome")
            for (let i = 0; i < 5; i++)
              socket.send(JSON.stringify({ t: "ctl", action: "takeOver" }));
        };
        socket.onclose = (e) => ok(e.code);
      }),
    uid(),
  );
  expect(result).toBe(1008);
  expect(
    (
      await page.request.post("/api/boards", { data: { name: "Blocked" } })
    ).status(),
  ).toBe(401);
});
