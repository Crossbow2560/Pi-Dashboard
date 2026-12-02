import { test, expect } from "@playwright/test";
test("editor sessions expire on logout", async ({ request }) => {
  const me = await (await request.get("/api/auth/me")).json();
  if (me.needsSetup)
    expect(
      (
        await request.post("/api/auth/setup", {
          data: { password: "editor-integration-test" },
        })
      ).ok(),
    ).toBe(true);
  expect(
    (
      await request.post("/api/auth/login", {
        data: { password: "editor-integration-test" },
      })
    ).ok(),
  ).toBe(true);
  const state = await request.storageState();
  const cookie = state.cookies.find((c) => c.name === "rb_session");
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe("Lax");
  const out = await request.post("/api/auth/logout");
  expect(out.ok()).toBe(true);
  expect((await request.get("/api/boards")).status()).toBe(401);
});
