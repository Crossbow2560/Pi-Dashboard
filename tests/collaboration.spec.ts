import {
  expect,
  test,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import { uid, type Board } from "../packages/shared/model";
async function login(request: APIRequestContext) {
  const me = await (await request.get("/api/auth/me")).json();
  expect(
    (
      await request.post("/api/auth/" + (me.needsSetup ? "setup" : "login"), {
        data: { password: "editor-integration-test" },
      })
    ).ok(),
  ).toBe(true);
}
async function screenRect(page: Page, selector: string) {
  const r = await page.locator(selector).first().boundingBox();
  if (!r) throw Error("Hidden " + selector);
  return r;
}
test("mirrors a drag and a pen stroke before release, then erases and restores ink", async ({
  page,
  browser,
  baseURL,
}) => {
  await login(page.request);
  await page.goto("/");
  await expect(
    page.locator(".board-world .rb-note-card").first(),
  ).toBeVisible();
  const dc = await browser.newContext({
    baseURL,
    viewport: { width: 1920, height: 1080 },
  });
  try {
    const kiosk = await dc.newPage();
    await kiosk.goto("/view");
    await expect(kiosk.locator(".kiosk-board")).toBeVisible();
    const id = await page
        .locator(".rb-note-card")
        .first()
        .getAttribute("data-id"),
      card = '[data-id="' + id + '"]';
    const orig = await kiosk.locator(card).getAttribute("style");
    const handle = await screenRect(page, card + " [data-drag]");
    await page.mouse.move(
      handle.x + handle.width * 0.45,
      handle.y + handle.height * 0.45,
    );
    await page.mouse.down();
    await page.mouse.move(
      handle.x + handle.width * 0.45 + 65,
      handle.y + handle.height * 0.45 + 52,
      { steps: 10 },
    );
    await expect(kiosk.locator(card)).not.toHaveAttribute("style", orig!);
    await page.mouse.up();
    await page.getByRole("button", { name: "Close inspector" }).click();
    await page.getByRole("button", { name: "Pen (P)" }).click();
    const area = await screenRect(page, ".viewport");
    const x = area.x + 30,
      y = area.y + 25;
    const layer = kiosk.locator("canvas.rb-ink"),
      before = Number((await layer.getAttribute("aria-label"))!.split(" ")[0]);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 12, { steps: 12 });
    await expect(layer).toHaveAttribute(
      "aria-label",
      before + 1 + " ink strokes",
    );
    await page.mouse.up();
    await page.getByRole("button", { name: "Eraser (E)" }).click();
    await page.mouse.click(x + 20, y + 6);
    await expect(layer).toHaveAttribute("aria-label", before + " ink strokes");
    await page.keyboard.press("Control+z");
    await expect(layer).toHaveAttribute(
      "aria-label",
      before + 1 + " ink strokes",
    );
  } finally {
    await dc.close();
  }
});
test("checklist rows can be added, edited, reordered and completed", async ({
  page,
}) => {
  await login(page.request);
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Add Todo", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add Todo", exact: true }).click();
  const card = page.locator(".rb-todo-card.rb-card-selected"),
    add = card.getByLabel("Add item");
  await add.fill("First task");
  await add.press("Enter");
  await add.fill("Second task");
  await add.press("Enter");
  await card.getByText("First task", { exact: true }).dblclick();
  const edit = card.getByLabel("Todo item", { exact: true });
  await edit.fill("Revised task");
  await edit.press("Enter");
  await card.getByRole("button", { name: "Check Revised task" }).click();
  await expect(
    card.getByRole("button", { name: "Uncheck Revised task" }),
  ).toBeVisible();
  const handles = card.locator(".rb-row-drag");
  await handles.first().dragTo(handles.last());
  await expect(card.locator(".rb-row-text").first()).toHaveText("Second task");
});
test("a second editor can take control of the kiosk", async ({
  page,
  browser,
  baseURL,
}) => {
  await login(page.request);
  await page.goto("/");
  await expect(page.locator(".board-world")).toBeVisible();
  const ec = await browser.newContext({
    baseURL,
    storageState: await page.context().storageState(),
  });
  try {
    const second = await ec.newPage();
    await second.goto("/");
    const takeover = second.getByRole("button", { name: /Take over/ });
    await expect(takeover).toBeVisible();
    await takeover.click();
    await expect(page.getByRole("button", { name: /Take over/ })).toBeVisible();
    await expect(takeover).toHaveCount(0);
  } finally {
    await ec.close();
  }
});
test("a token updates a subscribed kiosk gauge", async ({
  page,
  browser,
  baseURL,
}) => {
  await login(page.request);
  const key = "demo." + uid(),
    token = await (
      await page.request.post("/api/tokens", { data: { name: "Test sensor" } })
    ).json();
  await page.goto("/");
  await expect(page.locator(".board-world")).toBeVisible();
  const cfg = await (await page.request.get("/api/settings")).json(),
    board: Board = await (
      await page.request.get("/api/boards/" + cfg.activeBoardId)
    ).json();
  const gauge = board.items.find(
    (i) => i.type === "chart" && i.config.type === "gauge",
  );
  if (gauge?.type !== "chart") throw Error("Missing sample gauge");
  await page
    .locator('[data-id="' + gauge.id + '"] .rb-card-header')
    .click({ position: { x: 30, y: 10 } });
  const source = page
    .locator(".rb-chart-editor select")
    .filter({ has: page.locator('option[value="push"]') })
    .first();
  await source.selectOption("push");
  const input = page.getByLabel("Push key", { exact: true });
  await input.fill(key);
  await input.press("Tab");
  const dc = await browser.newContext({ baseURL });
  try {
    const kiosk = await dc.newPage();
    await kiosk.goto("/view");
    await expect(kiosk.locator(".kiosk-board")).toBeVisible();
    const resp = await page.request.post("/api/series/" + key, {
      headers: { Authorization: "Bearer " + token.token },
      data: { value: 42 },
    });
    expect(resp.ok()).toBe(true);
    await expect(
      kiosk.locator('[data-id="' + gauge.id + '"] .rb-big'),
    ).toHaveText(/42/, { timeout: 2000 });
  } finally {
    await dc.close();
  }
});
