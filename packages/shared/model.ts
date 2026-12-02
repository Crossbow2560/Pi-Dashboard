import { z } from "zod";
import { customAlphabet } from "nanoid";
import { chartSchema, defaultChart } from "./chart";
export const uid = customAlphabet("abcdefghijklmnopqrstuvwxyz0123456789", 12);
export const id = z.string().regex(/^[a-z0-9]{8,40}$/);
export const num = z.number().finite();
export const cameraSchema = z.object({
  cx: num,
  cy: num,
  vw: num.positive(),
  vh: num.positive(),
});
export type Camera = z.infer<typeof cameraSchema>;
export const color = num.int().min(0).max(7);
const base = z.object({
  id,
  x: num,
  y: num,
  w: num.positive().max(100000),
  h: num.positive().max(100000),
  z: num,
  color,
  locked: z.boolean().optional(),
  createdAt: num,
  updatedAt: num,
});
const timezone = z
  .string()
  .max(100)
  .refine((v) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: v });
      return true;
    } catch {
      return false;
    }
  })
  .nullable();
export const itemSchema = z.discriminatedUnion("type", [
  base.extend({
    type: z.literal("note"),
    text: z.string().max(20000),
    fontSize: z
      .union([
        z.literal(12),
        z.literal(14),
        z.literal(16),
        z.literal(20),
        z.literal(28),
      ])
      .optional(),
  }),
  base.extend({
    type: z.literal("todo"),
    title: z.string().max(500).optional(),
    todos: z
      .array(z.object({ id, text: z.string().max(500), done: z.boolean() }))
      .max(1000),
  }),
  base.extend({
    type: z.literal("heading"),
    text: z.string().max(20000),
    size: z.union([z.literal(24), z.literal(32), z.literal(48), z.literal(72)]),
    align: z.enum(["left", "center", "right"]),
  }),
  base.extend({
    type: z.literal("clock"),
    tz: timezone,
    hour12: z.boolean(),
    seconds: z.boolean(),
    style: z.enum(["digital", "analog"]),
    label: z.string().max(500).optional(),
  }),
  base.extend({
    type: z.literal("countdown"),
    label: z.string().max(500),
    targetIso: z.string().datetime({ offset: true }),
  }),
  base.extend({
    type: z.literal("image"),
    assetId: id,
    naturalW: num.positive(),
    naturalH: num.positive(),
  }),
  base.extend({ type: z.literal("chart"), config: chartSchema }),
]);
export type Item = z.infer<typeof itemSchema>;
export const stroke = z.object({
  id,
  c: color,
  w: num.positive().max(480),
  p: z
    .array(num)
    .min(2)
    .max(8000)
    .refine((p) => p.length % 2 === 0),
  t: num,
});
export type Stroke = z.infer<typeof stroke>;
const bookmark = z.object({
  id,
  name: z.string().trim().min(1).max(60),
  camera: cameraSchema,
});
export const boardSchema = z.object({
  id,
  name: z.string().trim().min(1).max(60),
  position: num,
  rev: num.int().nonnegative(),
  items: z.array(itemSchema).max(2000),
  strokes: z.array(stroke).max(5000),
  camera: cameraSchema,
  bookmarks: z.array(bookmark).max(50),
  createdAt: num,
  updatedAt: num,
});
export type Board = z.infer<typeof boardSchema>;
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const settingsSchema = z.object({
  activeBoardId: id,
  theme: z.enum(["midnight", "gruvbox", "daylight"]),
  kiosk: z.object({
    mode: z.enum(["follow", "pinned", "tour"]),
    fit: z.enum(["contain", "fill"]),
    pinned: z.object({ boardId: id, camera: cameraSchema }).nullable(),
    tour: z.object({
      steps: z
        .array(
          z.object({
            boardId: id,
            bookmarkId: id.optional(),
            seconds: num.min(5).max(600),
          }),
        )
        .max(100),
      loop: z.literal(true),
    }),
    hud: z.object({
      clock: z.boolean(),
      date: z.boolean(),
      boardName: z.boolean(),
      weather: z.boolean(),
      seconds: z.boolean(),
      hour12: z.boolean(),
      tz: timezone,
    }),
    grid: z.boolean(),
    weather: z.object({
      lat: num.min(-90).max(90).nullable(),
      lon: num.min(-180).max(180).nullable(),
      unit: z.enum(["C", "F"]),
    }),
    night: z.object({
      enabled: z.boolean(),
      start: hhmm,
      end: hhmm,
      dim: num.min(0).max(0.95),
    }),
    pixelShift: z.boolean(),
    dailyReload: z.boolean(),
  }),
});
export type Settings = z.infer<typeof settingsSchema>;
export function defaults(activeBoardId: string): Settings {
  return {
    activeBoardId,
    theme: "midnight",
    kiosk: {
      mode: "follow",
      fit: "contain",
      pinned: null,
      tour: { steps: [], loop: true },
      hud: {
        boardName: true,
        clock: true,
        date: true,
        weather: false,
        seconds: false,
        hour12: false,
        tz: null,
      },
      grid: true,
      weather: { lat: null, lon: null, unit: "C" },
      night: { enabled: false, start: "22:00", end: "07:00", dim: 0.85 },
      pixelShift: true,
      dailyReload: true,
    },
  };
}
export function newBoard(name: string, position = 0): Board {
  return {
    id: uid(),
    name,
    position,
    rev: 0,
    items: [],
    strokes: [],
    camera: { cx: 0, cy: 0, vw: 1280, vh: 760 },
    bookmarks: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}
export function newItem(
  type: Exclude<Item["type"], "image">,
  x: number,
  y: number,
): Item {
  const b = {
    id: uid(),
    x,
    y,
    w: 240,
    h: 160,
    z: 0,
    color: 4,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  switch (type) {
    case "note":
      return { ...b, type, text: "" };
    case "todo":
      return { ...b, type, color: 5, title: "Checklist", todos: [] };
    case "chart":
      return { ...b, type, w: 360, h: 240, color: 1, config: defaultChart() };
    case "heading":
      return {
        ...b,
        type,
        w: 320,
        h: 60,
        color: 0,
        text: "Heading",
        size: 32,
        align: "left",
      };
    case "clock":
      return {
        ...b,
        type,
        w: 220,
        h: 110,
        color: 0,
        tz: null,
        hour12: false,
        seconds: false,
        style: "digital",
      };
    case "countdown":
      return {
        ...b,
        type,
        h: 120,
        label: "Countdown",
        targetIso: new Date(Date.now() + 86400000).toISOString(),
      };
  }
}
export const opSchema = z.discriminatedUnion("k", [
  z.object({ k: z.literal("item.add"), item: itemSchema }),
  z.object({
    k: z.literal("item.patch"),
    id,
    patch: z.record(z.string(), z.unknown()),
  }),
  z.object({ k: z.literal("item.remove"), id }),
  z.object({ k: z.literal("item.front"), id }),
  z.object({ k: z.literal("item.back"), id }),
  z.object({ k: z.literal("bookmark.remove"), id }),
  z.object({ k: z.literal("stroke.add"), stroke }),
  z.object({ k: z.literal("stroke.remove"), ids: z.array(id).max(5000) }),
  z.object({
    k: z.literal("board.rename"),
    name: z.string().trim().min(1).max(60),
  }),
  z.object({ k: z.literal("camera.set"), camera: cameraSchema }),
  z.object({ k: z.literal("bookmark.add"), bookmark }),
  z.object({
    k: z.literal("bookmark.patch"),
    id,
    patch: bookmark.omit({ id: true }).partial(),
  }),
]);
export type Op = z.infer<typeof opSchema>;
export function reduce(start: Board, ops: Op[]) {
  const b = { ...start };
  const inverse: Op[] = [];
  for (const op of ops) {
    switch (op.k) {
      case "item.add":
        if (!b.items.some((i) => i.id === op.item.id)) {
          if (b.items.length >= 2000) throw Error("Card limit reached");
          b.items = [...b.items, op.item];
          inverse.unshift({ k: "item.remove", id: op.item.id });
        }
        break;
      case "item.remove": {
        const old = b.items.find((i) => i.id === op.id);
        if (old) {
          b.items = b.items.filter((i) => i !== old);
          inverse.unshift({ k: "item.add", item: old });
        }
        break;
      }
      case "item.patch":
      case "item.front":
      case "item.back": {
        const old = b.items.find((i) => i.id === op.id);
        if (!old) break;
        const patch =
          op.k === "item.patch"
            ? op.patch
            : {
                z:
                  op.k === "item.front"
                    ? Math.max(0, ...b.items.map((i) => i.z)) + 1
                    : Math.min(0, ...b.items.map((i) => i.z)) - 1,
              };
        const candidate = {
          ...old,
          ...patch,
          id: old.id,
          type: old.type,
          createdAt: old.createdAt,
        };
        // Null reverses an optional field introduced by an edit, including after a JSON round-trip.
        for (const key of ["fontSize", "locked", "title", "label"])
          if (patch[key] === null) Reflect.deleteProperty(candidate, key);
        const next = itemSchema.parse(candidate);
        const undo = Object.fromEntries(
          Object.keys(patch)
            .filter(
              (key) =>
                (key in next || key in old) &&
                !["id", "type", "createdAt"].includes(key),
            )
            .map((k) => [k, Reflect.get(old, k) ?? null]),
        );
        b.items = b.items.map((i) => (i === old ? next : i));
        inverse.unshift({ k: "item.patch", id: old.id, patch: undo });
        break;
      }
      case "stroke.add":
        if (!b.strokes.some((s) => s.id === op.stroke.id)) {
          if (b.strokes.length >= 5000) throw Error("Ink limit reached");
          b.strokes = [...b.strokes, op.stroke];
          inverse.unshift({ k: "stroke.remove", ids: [op.stroke.id] });
        }
        break;
      case "stroke.remove": {
        const ids = new Set(op.ids);
        inverse.unshift(
          ...b.strokes
            .filter((s) => ids.has(s.id))
            .map((stroke) => ({ k: "stroke.add" as const, stroke })),
        );
        b.strokes = b.strokes.filter((s) => !ids.has(s.id));
        break;
      }
      case "board.rename":
        inverse.unshift({ k: op.k, name: b.name });
        b.name = op.name;
        break;
      case "camera.set":
        inverse.unshift({ k: op.k, camera: b.camera });
        b.camera = op.camera;
        break;
      case "bookmark.add":
        if (!b.bookmarks.some((v) => v.id === op.bookmark.id)) {
          if (b.bookmarks.length >= 50) throw Error("View limit reached");
          b.bookmarks = [...b.bookmarks, op.bookmark];
          inverse.unshift({ k: "bookmark.remove", id: op.bookmark.id });
        }
        break;
      case "bookmark.patch":
      case "bookmark.remove": {
        const v = b.bookmarks.find((v) => v.id === op.id);
        if (!v) break;
        if (op.k === "bookmark.remove") {
          inverse.unshift({ k: "bookmark.add", bookmark: v });
          b.bookmarks = b.bookmarks.filter((a) => a !== v);
        } else {
          inverse.unshift({
            k: op.k,
            id: v.id,
            patch: { name: v.name, camera: v.camera },
          });
          b.bookmarks = b.bookmarks.map((a) =>
            a === v ? { ...a, ...op.patch } : a,
          );
        }
        break;
      }
    }
  }
  return { board: b, inverse };
}

export const strokeDelta = z
  .object({
    id,
    c: color,
    w: num.positive().max(480),
    t: num,
    offset: num.int().nonnegative().max(7998).multipleOf(2),
    p: z
      .array(num)
      .min(2)
      .max(8000)
      .refine((v) => v.length % 2 === 0),
  })
  .refine((v) => v.offset + v.p.length <= 8000);
