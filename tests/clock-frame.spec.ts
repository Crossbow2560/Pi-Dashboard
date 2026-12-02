import { expect, test } from "@playwright/test";

test("display time toggle persists and the kiosk guide stays legible at maximum zoom", async ({ page, browser, baseURL }) => {
  const me = await (await page.request.get("/api/auth/me")).json();
  await page.request.post("/api/auth/" + (me.needsSetup ? "setup" : "login"), {data:{password:"editor-integration-test"}});
  const dc = await browser.newContext({baseURL, viewport:{width:1920,height:1080}});
  try {
    const display = await dc.newPage();
    await page.goto("/");
    await display.goto("/view");
    const clock = display.locator(".kiosk-calendar time");
    await expect(clock).toHaveText(/AM|PM/);
    for (const twelve of [false,true]) {
      await page.getByRole("button",{name:"Settings",exact:true}).click();
      await page.getByRole("button",{name:"Display",exact:true}).click();
      await page.getByLabel("12-hour time",{exact:true}).setChecked(twelve);
      await page.getByRole("button",{name:"Save settings"}).click();
      const boardClock = display.locator(".rb-clock-card strong").first();
      if(twelve){await expect(clock).toHaveText(/AM|PM/);await expect(boardClock).toHaveText(/AM|PM/i)}
      else {await expect(clock).toHaveText(/^\d{2}:\d{2}$/);await expect(boardClock).not.toHaveText(/AM|PM/i)}
      await display.reload();
      await expect(display.locator(".kiosk-board")).toBeVisible();
      expect((await clock.innerText()).includes("M")).toBe(twelve);
    }
    const label = page.locator(".kframe span");
    const initial = (await label.boundingBox())!;
    for(let i=0;i<12;i++) await page.getByRole("button",{name:"Zoom in",exact:true}).click();
    await expect(page.getByRole("button",{name:"800%",exact:true})).toBeVisible();
    const box=(await label.boundingBox())!, viewport=(await page.locator(".viewport").boundingBox())!;
    expect(box.width).toBeCloseTo(initial.width,0);expect(box.height).toBeCloseTo(initial.height,0);
    expect(box.x).toBeGreaterThanOrEqual(viewport.x);expect(box.y).toBeGreaterThanOrEqual(viewport.y);
    await page.keyboard.press("k");await expect(label).toHaveCount(0);
    await page.getByRole("button",{name:"Fit board"}).click();
  } finally {await dc.close()}
});
