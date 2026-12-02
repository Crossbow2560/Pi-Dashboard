import { test, expect } from "@playwright/test";
test("first run and both board layouts", async ({ page, browser, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const me = await (await page.request.get("/api/auth/me")).json();
  await expect(
    page.getByRole("heading", {
      name: me.needsSetup ? "Set a password" : "Open your board",
    }),
  ).toBeVisible();
  if (process.env.CAPTURE_DOCS)
    await page.screenshot({ path: "docs/sign-in.png" });
  await page.getByLabel("Editor password").fill("editor-integration-test");
  await page
    .getByRole("button", {
      name: me.needsSetup ? "Create workspace" : "Open workspace",
    })
    .click();
  await expect(page.locator(".board-world .rb-card").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  if (process.env.CAPTURE_DOCS)
    await expect(page.locator(".rb-big").first()).toBeVisible();
  if (process.env.CAPTURE_DOCS)
    await page.screenshot({ path: "docs/editor.png" });
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1920, height: 1080 },
  });
  try {
    const view = await context.newPage();
    await view.goto("/view");
    await expect(view.locator(".kiosk-board img").first()).toBeVisible();
    await view.evaluate(() => document.fonts.ready);
    if (process.env.CAPTURE_DOCS)
      await expect(view.locator(".rb-big").first()).toBeVisible();
    if (process.env.CAPTURE_DOCS)
      await view.screenshot({ path: "docs/kiosk.png" });
  } finally {
    await context.close();
  }
});
