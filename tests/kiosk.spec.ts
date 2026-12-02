import { expect, test } from "@playwright/test";

test.describe("unattended display", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("renders the HUD and has no board editing controls", async ({
    page,
  }) => {
    await page.goto("/view");
    await expect(page.locator(".kiosk-calendar time")).toContainText(
      /\d+:\d\d/,
    );
    const display = page.locator(".kiosk-board");
    await expect(display).toBeVisible();
    await expect(
      display.locator('button,input,textarea,[contenteditable="true"]'),
    ).toHaveCount(0);
    await page.keyboard.press("n");
    await page.keyboard.press("Delete");
    await page.mouse.dblclick(110, 440);
    await expect(
      display.locator('button,input,textarea,[contenteditable="true"]'),
    ).toHaveCount(0);
    await page.keyboard.press("i");
    await expect(page.locator(".kiosk-diagnostics")).toContainText("Connected");
  });

  test("reloads its last snapshot offline and reconnects", async ({
    page,
    context,
  }) => {
    await page.goto("/view");
    await expect(page.locator(".kiosk-board")).toBeVisible();
    const boardName = await page.locator(".kiosk-name").innerText();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          if (!registration?.active || !navigator.serviceWorker.controller)
            return false;
          return await new Promise<boolean>((resolve) => {
            const open = indexedDB.open("rpi-board-display", 1);
            open.onsuccess = () => {
              const db = open.result;
              const req = db
                .transaction("snapshots")
                .objectStore("snapshots")
                .get("current");
              req.onsuccess = () => {
                db.close();
                resolve(Boolean(req.result?.board));
              };
              req.onerror = () => {
                db.close();
                resolve(false);
              };
            };
            open.onerror = () => resolve(false);
          });
        }),
      )
      .toBe(true);
    await context.setOffline(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator(".kiosk-name")).toHaveText(boardName);
    await expect(page.locator(".kiosk-board")).toBeVisible();
    await expect(page.locator(".kiosk-offline")).toContainText("Reconnecting", {
      timeout: 8000,
    });
    await context.setOffline(false);
    await expect(page.locator(".kiosk-offline")).toHaveCount(0, {
      timeout: 15000,
    });
    await expect(page.locator(".kiosk-name")).toHaveText(boardName);
  });
});
