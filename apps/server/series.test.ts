import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import Database from "better-sqlite3";
import { registerSeries, extractNumber } from "./series";
import { chartSchema, defaultChart } from "../../packages/shared/chart";
describe("Series and tokens", () => {
  let app: FastifyInstance, db: Database.Database;
  beforeEach(async () => {
    app = Fastify();
    db = new Database(":memory:");
    registerSeries(
      app,
      db,
      (r) => r.headers.cookie === "editor",
      (r) => r.headers.cookie === "editor" || r.headers.cookie === "display",
    );
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
    db.close();
  });
  it("validates chart inputs and extracts numeric JSON paths", () => {
    expect(chartSchema.safeParse(defaultChart("gauge")).success).toBe(true);
    expect(
      chartSchema.safeParse({ ...defaultChart(), series: [] }).success,
    ).toBe(false);
    expect(
      extractNumber(
        { data: { items: [{ price: 42 }] } },
        "data.items[0].price",
      ),
    ).toBe(42);
    expect(() => extractNumber({ price: "42" }, "price")).toThrow();
  });
  it("requires an editor to issue tokens and a token to push series", async () => {
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/tokens",
          headers: { cookie: "display" },
          payload: { name: "Display" },
        })
      ).statusCode,
    ).toBe(403);
    const issue = await app.inject({
      method: "POST",
      url: "/api/tokens",
      headers: { cookie: "editor" },
      payload: { name: "Test sensor" },
    });
    expect(issue.statusCode).toBe(201);
    const { id, token } = issue.json();
    const listing = await app.inject({
      url: "/api/tokens",
      headers: { cookie: "editor" },
    });
    expect(listing.body).not.toContain(token);
    expect(listing.body).not.toContain("hash");
    const push = (authorization: string) =>
      app.inject({
        method: "POST",
        url: "/api/series/demo.test",
        headers: { authorization },
        payload: {
          points: [
            { ts: 100, value: 5 },
            { ts: 199, value: 15 },
            { ts: 200, value: 40 },
          ],
        },
      });
    expect((await push("Bearer invalid")).statusCode).toBe(401);
    expect((await push("Bearer " + token)).json()).toEqual({ count: 3 });
    const result = await app.inject({
      url: "/api/series/demo.test?from=100&to=299&points=2",
      headers: { cookie: "display" },
    });
    expect(result.json().points).toEqual([
      { ts: 100, value: 10 },
      { ts: 200, value: 40 },
    ]);
    await app.inject({
      method: "DELETE",
      url: "/api/tokens/" + id,
      headers: { cookie: "editor" },
    });
    expect((await push("Bearer " + token)).statusCode).toBe(401);
  });
});
