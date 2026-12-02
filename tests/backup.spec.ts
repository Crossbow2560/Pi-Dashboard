import { test, expect } from "@playwright/test";
import { unzipSync, strFromU8, zipSync, strToU8 } from "fflate";
import { newBoard, type Board } from "../packages/shared/model";
test("ZIP export and import restore board documents and settings", async ({
  request,
}) => {
  const me = await (await request.get("/api/auth/me")).json();
  expect(
    (
      await request.post("/api/auth/" + (me.needsSetup ? "setup" : "login"), {
        data: { password: "editor-integration-test" },
      })
    ).ok(),
  ).toBe(true);
  const original = await (await request.get("/api/export")).body();
  const archive = unzipSync(original);
  const boards = JSON.parse(strFromU8(archive["boards.json"])) as Board[];
  const extra = newBoard("Archive round trip");
  boards.push(extra);
  archive["boards.json"] = strToU8(JSON.stringify(boards));
  const upload = (bytes: Uint8Array) =>
    request.post("/api/import", {
      multipart: {
        archive: {
          name: "boards.zip",
          mimeType: "application/zip",
          buffer: Buffer.from(bytes),
        },
      },
    });
  try {
    expect((await upload(zipSync(archive))).ok()).toBe(true);
    expect(
      (await (await request.get("/api/boards/" + extra.id)).json()).name,
    ).toBe("Archive round trip");
  } finally {
    expect((await upload(original)).ok()).toBe(true);
  }
  expect((await request.get("/api/boards/" + extra.id)).status()).toBe(404);
});
