import { expect, test } from "@playwright/test";

for (const width of [1280, 390]) {
  test(`inspector preserves the canvas and clicked card at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const me = await (await page.request.get("/api/auth/me")).json();
    await page.request.post("/api/auth/" + (me.needsSetup ? "setup" : "login"), {
      data: { password: "editor-integration-test" },
    });
    await page.goto("/");
    const viewport = page.locator(".viewport");
    const world = page.locator(".board-world");
    const note = page.locator(".rb-note-card").first();
    const gauge = page.locator(".rb-chart-card").last();
    await expect(note).toBeVisible();
    await page.getByRole("button", { name: "Fit board" }).click();
    const initial = await viewport.boundingBox();
    const transform = await world.getAttribute("style");
    for (const card of [note, gauge]) {
      const handle = card.locator("[data-drag]").first();
      const bounds = (await handle.boundingBox())!;
      const x = bounds.x + bounds.width * 0.45, y = bounds.y + bounds.height / 2;
      await page.mouse.click(x, y);
      const panel = page.locator(".inspector");
      await expect(panel).toBeVisible();
      expect(await viewport.boundingBox()).toEqual(initial);
      await expect(world).toHaveAttribute("style", transform!);
      expect(await handle.boundingBox()).toEqual(bounds);
      expect(await page.evaluate(({x,y}) => Boolean(document.elementFromPoint(x,y)?.closest("[data-id]")), {x,y})).toBe(true);
      await page.getByRole("button", { name: "Close inspector" }).click();
      await expect(panel).toHaveCount(0);
      expect(await viewport.boundingBox()).toEqual(initial);
    }
    // Select the board’s cards with the keyboard so the group inspector uses the same overlay.
    await page.keyboard.press("Control+a");
    await expect(page.locator(".inspector .panel-head")).toContainText("selected");
    expect(await viewport.boundingBox()).toEqual(initial);
    await page.getByRole("button", { name: "Close inspector" }).click();
    await expect(page.locator(".inspector")).toHaveCount(0);
    await expect(world).toHaveAttribute("style", transform!);
  });
}
