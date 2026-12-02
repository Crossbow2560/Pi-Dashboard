import { describe, expect, it } from "vitest";
import {
  boardSchema,
  reduce,
  newBoard,
  newItem,
  opSchema,
  stroke,
  uid,
  type Op,
} from "./model";
import { frame, screen, world, zoom } from "./camera";
describe("board operations", () => {
  it("applies batches atomically, ignores duplicate additions and merges patches per field", () => {
    const b = newBoard("Main"),
      i = newItem("note", 1, 2);
    const ops: Op[] = [
      { k: "item.add", item: i },
      { k: "item.add", item: i },
      { k: "item.patch", id: i.id, patch: { x: 42 } },
      { k: "item.patch", id: i.id, patch: { y: 19 } },
      { k: "item.patch", id: uid(), patch: { y: 0 } },
    ];
    const change = reduce(b, ops);
    expect(change.board.items).toHaveLength(1);
    expect(change.board.items[0]).toMatchObject({ x: 42, y: 19 });
    expect(b.items).toEqual([]);
    const undo = reduce(change.board, change.inverse);
    expect(undo.board).toEqual(b);
    expect(reduce(b, undo.inverse).board).toEqual(change.board);
    expect(() =>
      reduce(change.board, [
        { k: "item.patch", id: i.id, patch: { text: "a".repeat(20001) } },
      ]),
    ).toThrow();
  });
  it("reverses optional fields over the wire", () => {
    const b = newBoard("Main"),
      item = newItem("note", 0, 0);
    b.items = [item];
    const updated = reduce(b, [
      { k: "item.patch", id: item.id, patch: { fontSize: 20, locked: true } },
    ]);
    expect(
      reduce(updated.board, JSON.parse(JSON.stringify(updated.inverse))).board,
    ).toEqual(b);
  });
  it("restores erased ink and validates board, ink and item limits", () => {
    const b = newBoard("Ink"),
      s = { id: uid(), c: 0, w: 2, t: 0, p: [0, 0, 5, 4] };
    const added = reduce(b, [{ k: "stroke.add", stroke: s }]).board;
    const removed = reduce(added, [{ k: "stroke.remove", ids: [s.id] }]);
    expect(reduce(removed.board, removed.inverse).board).toEqual(added);
    expect(stroke.safeParse({ ...s, p: [1, 2, 3] }).success).toBe(false);
    expect(boardSchema.safeParse({ ...b, name: "a".repeat(61) }).success).toBe(
      false,
    );
    expect(stroke.safeParse({ ...s, p: Array(8002).fill(0) }).success).toBe(
      false,
    );
    expect(
      opSchema.safeParse({
        k: "item.add",
        item: { ...newItem("note", 0, 0), id: "bad" },
      }).success,
    ).toBe(false);
  });
});
describe("world camera", () => {
  const camera = { cx: -71, cy: 300, vw: 2000, vh: 500 };
  it("round trips screen coordinates across aspect ratios", () => {
    for (const [w, h] of [
      [1920, 1080],
      [1080, 1920],
      [2, 5000],
    ]) {
      const p = screen(camera, w, h, -170, 249);
      const orig = world(camera, w, h, p.x, p.y);
      expect(orig.x).toBeCloseTo(-170);
      expect(orig.y).toBeCloseTo(249);
    }
  });
  it("computes contain/fill frames and handles zero sizes", () => {
    expect(zoom(camera, 1000, 500)).toBe(0.5);
    expect(zoom(camera, 1000, 500, "fill")).toBe(1);
    expect(frame(camera, 1000, 500, "contain")).toEqual({
      x: -1071,
      y: -200,
      w: 2000,
      h: 1000,
    });
    expect(zoom({ ...camera, vw: 0, vh: 0 }, 0, 0)).toBe(16);
  });
});
