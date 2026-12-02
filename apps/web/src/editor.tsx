import { render, type ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  Cpu,
  Monitor,
  MousePointer2,
  Hand,
  PenLine,
  Eraser,
  StickyNote,
  ListChecks,
  ChartNoAxesCombined,
  ImagePlus,
  ChevronDown,
  Plus,
  Minus,
  Maximize,
  Undo2,
  Redo2,
  Settings as Gear,
  Eye,
  Bookmark,
  MoreHorizontal,
  X,
  Lock,
  Unlock,
  Copy,
  Trash2,
  Layers,
  ArrowUp,
  ArrowDown,
  LogIn,
} from "lucide-preact";
import { BoardCanvas } from "./Canvas";
import { ChartEditor } from "./charts";
import { SettingsPanel } from "./SettingsPanel";
import { api, useBoard } from "./sync";
import {
  uid,
  newItem,
  type Item,
  type Op,
  type Camera,
  type Board,
  type Stroke,
} from "../../../packages/shared/model";
import { clamp, zoom, world, frame } from "../../../packages/shared/camera";
import "./style.css";
type Tool = "select" | "hand" | "pen" | "eraser";
type Place = { x: number; y: number };
function Btn({
  label,
  children,
  click,
  active = false,
  disabled = false,
}: {
  label: string;
  children: ComponentChildren;
  click: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      class={active ? "active" : ""}
      onClick={click}
    >
      {children}
    </button>
  );
}
function Brand() {
  return (
    <span class="brand">
      <Cpu size={20} /> RPi Board
    </span>
  );
}
function Auth({ setup, onDone }: { setup: boolean; onDone: () => void }) {
  const [value, set] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  return (
    <div class="auth">
      <header>
        <Brand />
        <span class="hardware">
          <i /> Local workspace
        </span>
      </header>
      <main>
        <section class="auth-photo">
          <img
            src="/demo.webp"
            alt="A Raspberry Pi on an electronics workbench"
          />
          <div>
            <Cpu size={28} />
            <h2>Workbench</h2>
            <span>Raspberry Pi bulletin board</span>
          </div>
        </section>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            wait(true);
            try {
              await api("/api/auth/" + (setup ? "setup" : "login"), "POST", {
                password: value,
              });
              onDone();
            } catch (e) {
              fail(String((e as Error).message));
            } finally {
              wait(false);
            }
          }}
        >
          <span class="auth-icon">
            <Layers />
          </span>
          <h1>{setup ? "Set a password" : "Open your board"}</h1>
          <p>
            {setup
              ? "Choose a password for editing your board from any browser on your local network."
              : "Sign in to edit your workspace and control the kiosk display."}
          </p>
          <label>
            Editor password
            <input
              type="password"
              autoComplete={setup ? "new-password" : "current-password"}
              minLength={8}
              required
              placeholder={
                setup ? "At least 8 characters" : "Enter your password"
              }
              value={value}
              onInput={(e) => set(e.currentTarget.value)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button class="primary" disabled={busy}>
            <LogIn size={16} />
            {setup ? "Create workspace" : "Open workspace"}
          </button>
          <a href="/view">
            <Monitor size={16} /> Open kiosk view
          </a>
        </form>
      </main>
    </div>
  );
}
function Entry() {
  const [mode, set] = useState<
    "loading" | "setup" | "login" | "editor" | "error"
  >("loading");
  useEffect(() => {
    api<{ authenticated: boolean; needsSetup: boolean }>("/api/auth/me")
      .then((v) =>
        set(v.authenticated ? "editor" : v.needsSetup ? "setup" : "login"),
      )
      .catch(() => set("error"));
  }, []);
  if (mode === "editor") return <Editor />;
  if (mode === "setup" || mode === "login")
    return <Auth setup={mode === "setup"} onDone={() => set("editor")} />;
  return (
    <div class="loading">
      {mode === "error"
        ? "Could not reach the board server."
        : "Opening workspace…"}
    </div>
  );
}
type Gesture = {
  kind:
    | "pan"
    | "draw"
    | "erase"
    | "move"
    | "resize"
    | "marquee"
    | "frame"
    | "frameSize";
  start: Place;
  camera: Camera;
  items: Item[];
  stroke?: Stroke;
  erased: Set<string>;
  corner?: string;
  sent?: number;
};
function Editor() {
  const s = useBoard("editor"),
    { board, settings } = s;
  const [tool, setTool] = useState<Tool>("select"),
    [selected, select] = useState<string[]>([]),
    [menu, show] = useState(""),
    [inspector, inspect] = useState(true),
    [inspectorPlacement, placeInspector] = useState(""),
    [preview, see] = useState(false),
    [kframe, showFrame] = useState(true),
    [color, inkColor] = useState(4),
    [brush, inkSize] = useState(3),
    [toast, tell] = useState(""),
    [confirm, ask] = useState(""),
    [renameId,rename]=useState(""),
    [localCam, setCam] = useState<Camera | null>(null),
    [ghost, move] = useState<Record<string, Partial<Item>>>({}),
    [ink, draw] = useState<Stroke | null>(null),
    [hidden, erase] = useState<Set<string>>(new Set()),
    [box, marquee] = useState<{
      x: number;
      y: number;
      w: number;
      h: number;
    } | null>(null),
    [size, resize] = useState({ w: 1000, h: 700 }),
    [context, contextAt] = useState<Place | null>(null),
    [pinGhost, setPinGhost] = useState<Camera | null>(null);
  const area = useRef<HTMLDivElement>(null),
    file = useRef<HTMLInputElement>(null),
    gesture = useRef<Gesture | null>(null),
    hist = useRef(new Map<string, { undo: Op[][]; redo: Op[][] }>()),
    cameraTimer = useRef<ReturnType<typeof setTimeout>>(),
    boardClick=useRef<ReturnType<typeof setTimeout>>(),
    lastSend = useRef(0),
    space = useRef(false),
    pointer = useRef<Place | null>(null),
    liveCam = useRef<Camera | null>(null),
    boardId = useRef(""),
    latest = useRef(s);
  latest.current = s;
  useEffect(() => {
    if (!area.current) return;
    const obs = new ResizeObserver(([v]) =>
      resize({ w: v.contentRect.width, h: v.contentRect.height }),
    );
    obs.observe(area.current);
    return () => obs.disconnect();
  }, [!!board]);
  useLayoutEffect(() => {
    select([]);
    setCam(null);
    liveCam.current = null;
    clearTimeout(cameraTimer.current);
    boardId.current = board?.id || "";
    move({});
    draw(null);
    erase(new Set());
    gesture.current = null;
  }, [board?.id]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => tell(""), 2200);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (s.issue) tell(s.issue);
  }, [s.issue]);
  const camera = localCam ||
    board?.camera || { cx: 0, cy: 0, vw: 1000, vh: 700 };
  const z = zoom(camera, size.w, size.h);
  const picked = board?.items.filter((i) => selected.includes(i.id)) || [],
    one = picked.length === 1 ? picked[0] : undefined;
  const leader = s.leader?.id === s.clientId;
  function take() {
    if (!leader) {
      s.send({ t: "ctl", action: "takeOver" });
      if (board) s.send({ t: "ctl", action: "switchBoard", boardId: board.id });
    }
  }
  function history() {
    if (!board) throw Error("Board unavailable");
    if (!hist.current.has(board.id))
      hist.current.set(board.id, { undo: [], redo: [] });
    return hist.current.get(board.id)!;
  }
  function commit(ops: Op[], record = true) {
    if (!ops.length) return;
    if (!s.connected) {
      tell("Reconnect to edit");
      return;
    }
    try {
      const inverse = s.commit(ops);
      if (record && inverse.length) {
        const h = history();
        h.undo.push(inverse);
        if (h.undo.length > 200) h.undo.shift();
        h.redo = [];
      }
    } catch (e) {
      tell((e as Error).message);
    }
  }
  function undo(redo = false) {
    const h = history(),
      from = redo ? h.redo : h.undo,
      to = redo ? h.undo : h.redo,
      ops = from.pop();
    if (ops) to.push(s.commit(ops));
    else tell(redo ? "Nothing to redo" : "Nothing to undo");
  }
  const patch = (id: string, patch: Record<string, unknown>) => {
    const old = board?.items.find((i) => i.id === id);
    if (old?.type === "todo" && Array.isArray(patch.todos))
      patch = { ...patch, h: Math.max(112, 96 + patch.todos.length * 27) };
    commit([{ k: "item.patch", id, patch }]);
  };
  function eph(kind: string, data: unknown) {
    if (Date.now() - lastSend.current >= (kind === "stroke" ? 50 : 34)) {
      lastSend.current = Date.now();
      s.send({ t: "eph", kind, boardId: board?.id, data });
      return true;
    }
    return false;
  }
  function changeCam(c: Camera) {
    take();
    liveCam.current = c;
    setCam(c);
    eph("camera", c);
    clearTimeout(cameraTimer.current);
    const key = board?.id;
    cameraTimer.current = setTimeout(() => {
      if (key === latest.current.board?.id) {
        latest.current.send({
          t: "eph",
          kind: "camera",
          boardId: key,
          data: c,
        });
        latest.current.commit([{ k: "camera.set", camera: c }]);
      }
    }, 500);
  }
  useLayoutEffect(() => {
    const current = liveCam.current || latest.current.board?.camera;
    if (
      !current ||
      !leader ||
      !area.current ||
      area.current.clientWidth < 1 ||
      area.current.clientHeight < 1
    )
      return;
    const w = area.current.clientWidth,
      h = area.current.clientHeight,
      scale = clamp(zoom(current, w, h), 0.05, 8);
    if (
      Math.abs(current.vw - w / scale) > 0.01 ||
      Math.abs(current.vh - h / scale) > 0.01
    )
      changeCam({ ...current, vw: w / scale, vh: h / scale });
  }, [size.w, size.h, board?.id, leader]);
  function zoomTo(next: number, pos = { x: size.w / 2, y: size.h / 2 }) {
    const scale = clamp(next, 0.05, 8),
      p = world(camera, size.w, size.h, pos.x, pos.y);
    changeCam({
      cx: p.x - (pos.x - size.w / 2) / scale,
      cy: p.y - (pos.y - size.h / 2) / scale,
      vw: size.w / scale,
      vh: size.h / scale,
    });
  }
  function fit(selection = false) {
    const cards = selection ? picked : board?.items || [];
    const xs = cards.flatMap((i) => [i.x, i.x + i.w]),
      ys = cards.flatMap((i) => [i.y, i.y + i.h]);
    if (!selection)
      for (const st of board?.strokes || [])
        for (let i = 0; i < st.p.length; i += 2) {
          xs.push(st.p[i]);
          ys.push(st.p[i + 1]);
        }
    if (!xs.length) {
      zoomTo(1);
      return;
    }
    const min = xs.reduce((a, b) => Math.min(a, b)),
      max = xs.reduce((a, b) => Math.max(a, b)),
      top = ys.reduce((a, b) => Math.min(a, b)),
      bottom = ys.reduce((a, b) => Math.max(a, b)),
      scale = clamp(
        Math.min(size.w / (max - min + 100), size.h / (bottom - top + 100)),
        0.05,
        1,
      );
    changeCam({
      cx: (min + max) / 2,
      cy: (top + bottom) / 2,
      vw: size.w / scale,
      vh: size.h / scale,
    });
  }
  function add(
    type: Exclude<Item["type"], "image"> | "stat",
    loc?: Place,
    text?: string,
  ) {
    if (!board) return;
    const offset = board.items.length % 8;
    const c = newItem(type === "stat" ? "chart" : type, 0, 0);
    c.x = (loc?.x ?? camera.cx + offset * 22) - c.w / 2;
    c.y = (loc?.y ?? camera.cy + offset * 18) - c.h / 2;
    c.z = Math.max(0, ...board.items.map((i) => i.z)) + 1;
    if (c.type === "note") c.text = text || "";
    if (type === "stat" && c.type === "chart") c.config.type = "stat";
    commit([{ k: "item.add", item: c }]);
    select([c.id]);
    inspect(true);
    show("");
    setTool("select");
    if (type === "note")
      setTimeout(
        () =>
          area.current
            ?.querySelector<HTMLTextAreaElement>(
              '[data-id="' + c.id + '"] textarea',
            )
            ?.focus(),
        40,
      );
  }
  function remove() {
    commit(
      picked
        .filter((i) => !i.locked)
        .map((i) => ({ k: "item.remove", id: i.id })),
    );
    select([]);
    contextAt(null);
  }
  function duplicate() {
    const clones = picked.map((i) => ({
      ...i,
      id: uid(),
      x: i.x + 24,
      y: i.y + 24,
    }));
    commit(clones.map((item) => ({ k: "item.add", item })));
    select(clones.map((i) => i.id));
  }
  function switchBoard(id: string) {
    take();
    s.choose(id);
    s.send({ t: "ctl", action: "switchBoard", boardId: id });
    show("");
  }
  async function upload(files: FileList | File[], at?: Place) {
    const target = board;
    if (!target) return;
    for (const f of Array.from(files)) {
      try {
        const form = new FormData();
        form.append("image", f);
        const r = await fetch("/api/assets?boardId=" + target.id, {
          method: "POST",
          body: form,
        });
        const a = await r.json();
        if (!r.ok) throw Error(a.error);
        if (latest.current.board?.id !== target.id) continue;
        const ratio = Math.min(1, 460 / a.w, 380 / a.h),
          w = a.w * ratio,
          h = a.h * ratio;
        const item: Item = {
          ...newItem(
            "note",
            (at?.x ?? camera.cx) - w / 2,
            (at?.y ?? camera.cy) - h / 2,
          ),
          type: "image",
          w,
          h,
          assetId: a.assetId,
          naturalW: a.w,
          naturalH: a.h,
          color: 1,
          z: Math.max(0, ...target.items.map((i) => i.z)) + 1,
        };
        commit([{ k: "item.add", item }]);
        select([item.id]);
        tell("Image added");
      } catch (e) {
        tell((e as Error).message);
      }
    }
  }
  const loc = (x: number, y: number) => {
    const r = area.current!.getBoundingClientRect();
    return { x: x - r.left, y: y - r.top };
  };
  const point = (p: Place) => world(camera, size.w, size.h, p.x, p.y);
  function pin(c = camera) {
    take();
    s.send({ t: "ctl", action: "pinCamera", boardId: board?.id, camera: c });
    setPinGhost(null);
    show("");
  }
  function toggleLive() {
    if (settings?.kiosk.mode === "follow") pin();
    else {
      take();
      s.send({ t: "ctl", action: "setMode", mode: "follow" });
    }
  }
  const touches = useRef(new Map<number, Place>()),
    pinch = useRef<{ distance: number; anchor: Place; scale: number } | null>(
      null,
    );
  function start(e: PointerEvent) {
    if (!board || !area.current || e.button === 2) return;
    const t = e.target as HTMLElement;
    take();
    if (e.pointerType === "touch") {
      const p = loc(e.clientX, e.clientY);
      touches.current.set(e.pointerId, p);
      if (touches.current.size === 2) {
        const [a, b] = [...touches.current.values()];
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        pinch.current = {
          distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
          anchor: point(mid),
          scale: z,
        };
        gesture.current = null;
        draw(null);
        move({});
        area.current.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
    }
    contextAt(null);
    show("");
    ask("");
    const start = loc(e.clientX, e.clientY),
      p = point(start),
      card = t.closest<HTMLElement>("[data-id]"),
      item = board.items.find((i) => i.id === card?.dataset.id);
    let kind: Gesture["kind"] = "pan";
    let items: Item[] = [];
    let line: Stroke | undefined;
    if (e.button === 1 || space.current || tool === "hand") {
      kind = "pan";
    } else if (t.closest("[data-frame]")) {
      kind = t.closest("[data-frame-resize]") ? "frameSize" : "frame";
    } else if (tool === "pen") {
      kind = "draw";
      line = {
        id: uid(),
        p: [p.x, p.y],
        c: color,
        w: brush / z,
        t: Date.now(),
      };
      draw(line);
    } else if (tool === "eraser") kind = "erase";
    else if (item) {
      const multi = e.ctrlKey || e.shiftKey || e.metaKey;
      const ids = multi
        ? selected.includes(item.id)
          ? selected.filter((v) => v !== item.id)
          : [...selected, item.id]
        : selected.includes(item.id)
          ? selected
          : [item.id];
      select(ids);
      placeInspector([
        start.x > size.w - 328 ? "from-left" : "",
        start.y > size.h / 2 ? "from-top" : "",
      ].join(" "));
      inspect(true);
      if (!multi && item.z < Math.max(...board.items.map((i) => i.z)))
        commit([{ k: "item.front", id: item.id }]);
      if (
        t.closest("textarea,input,button,select,[contenteditable=true]") ||
        multi
      )
        return;
      if (
        !item.locked &&
        (t.closest("[data-drag],[data-resize]") ||
          item.type === "image" ||
          item.type === "heading")
      ) {
        kind = t.closest("[data-resize]") ? "resize" : "move";
        items = board.items.filter((i) => ids.includes(i.id) && !i.locked);
        if (kind === "resize") items = [item];
      } else return;
    } else if (e.shiftKey) kind = "marquee";
    else select([]);
    e.preventDefault();
    area.current.setPointerCapture(e.pointerId);
    gesture.current = {
      kind,
      start,
      camera:
        (kind === "frame" || kind === "frameSize"
          ? settings?.kiosk.pinned?.camera
          : null) || camera,
      items,
      stroke: line,
      erased: new Set(),
      corner:
        t.closest<HTMLElement>("[data-frame-resize]")?.dataset.frameResize ||
        t.closest<HTMLElement>("[data-resize]")?.dataset.resize,
    };
    if (kind === "erase") track(e);
  }
  function track(e: PointerEvent) {
    const pos = loc(e.clientX, e.clientY),
      p = point(pos);
    pointer.current = p;
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, pos);
    if (pinch.current && touches.current.size === 2) {
      const [a, b] = [...touches.current.values()],
        g = pinch.current,
        scale = clamp(
          (g.scale * Math.hypot(a.x - b.x, a.y - b.y)) / g.distance,
          0.05,
          8,
        );
      changeCam({
        cx: g.anchor.x - (a.x + b.x - size.w) / 2 / scale,
        cy: g.anchor.y - (a.y + b.y - size.h) / 2 / scale,
        vw: size.w / scale,
        vh: size.h / scale,
      });
      return;
    }
    const g = gesture.current;
    if (!g || !board) return;
    const dx = (pos.x - g.start.x) / z,
      dy = (pos.y - g.start.y) / z;
    switch (g.kind) {
      case "pan":
        changeCam({
          ...g.camera,
          cx: g.camera.cx - dx,
          cy: g.camera.cy - dy,
          vw: size.w / z,
          vh: size.h / z,
        });
        break;
      case "frame":
        setPinGhost({
          ...g.camera,
          cx: g.camera.cx + dx,
          cy: g.camera.cy + dy,
        });
        break;
      case "frameSize": {
        const screen = s.displays[0]?.screen;
        if (!screen || !settings) break;
        const r = frame(g.camera, screen.w, screen.h, settings.kiosk.fit),
          sx = g.corner?.endsWith("w") ? -1 : 1,
          sy = g.corner?.startsWith("n") ? -1 : 1;
        const scale = Math.max(
          0.1,
          1 + (sx * dx * r.w + sy * dy * r.h) / (r.w * r.w + r.h * r.h),
        );
        setPinGhost({
          ...g.camera,
          cx: g.camera.cx + (sx * (scale - 1) * r.w) / 2,
          cy: g.camera.cy + (sy * (scale - 1) * r.h) / 2,
          vw: g.camera.vw * scale,
          vh: g.camera.vh * scale,
        });
        break;
      }
      case "draw":
        if (g.stroke && g.stroke.p.length < 8000) {
          g.stroke = { ...g.stroke, p: [...g.stroke.p, p.x, p.y] };
          draw(g.stroke);
          const offset = g.sent || 0;
          if (
            eph("stroke", { ...g.stroke, offset, p: g.stroke.p.slice(offset) })
          )
            g.sent = g.stroke.p.length;
        }
        break;
      case "erase": {
        for (const st of board.strokes) {
          for (let i = 0; i < st.p.length; i += 2) {
            const x = st.p[i],
              y = st.p[i + 1],
              a = (st.p[i + 2] ?? x) - x,
              b = (st.p[i + 3] ?? y) - y,
              f = clamp(
                ((p.x - x) * a + (p.y - y) * b) / (a * a + b * b || 1),
                0,
                1,
              );
            if (
              Math.hypot(x + f * a - p.x, y + f * b - p.y) <
              10 / z + st.w / 2
            ) {
              g.erased.add(st.id);
              break;
            }
          }
        }
        erase(new Set(g.erased));
        break;
      }
      case "marquee": {
        const a = point(g.start);
        marquee({
          x: Math.min(a.x, p.x),
          y: Math.min(a.y, p.y),
          w: Math.abs(p.x - a.x),
          h: Math.abs(p.y - a.y),
        });
        break;
      }
      case "move":
      case "resize": {
        const changes: Record<string, Partial<Item>> = {};
        for (const i of g.items) {
          const w = Math.max(
            i.type === "image" ? 40 : i.type === "chart" ? 200 : 140,
            i.w + (g.corner?.endsWith("w") ? -dx : dx),
          );
          const h =
            i.type === "image"
              ? (w * i.naturalH) / i.naturalW
              : Math.max(
                  i.type === "chart" ? 140 : 70,
                  i.h + (g.corner?.startsWith("n") ? -dy : dy),
                );
          changes[i.id] =
            g.kind === "move"
              ? { x: i.x + dx, y: i.y + dy }
              : {
                  w,
                  h,
                  x: g.corner?.endsWith("w") ? i.x + i.w - w : i.x,
                  y: g.corner?.startsWith("n") ? i.y + i.h - h : i.y,
                };
        }
        move(changes);
        const i = g.items[0];
        if (i) eph("drag", { id: i.id, x: i.x, y: i.y, ...changes[i.id] });
        break;
      }
    }
  }
  function end(e: PointerEvent) {
    touches.current.delete(e.pointerId);
    if (touches.current.size < 2) pinch.current = null;
    const g = gesture.current;
    if (!g || !board) return;
    gesture.current = null;
    if (g.kind === "draw" && g.stroke)
      commit([{ k: "stroke.add", stroke: g.stroke }]);
    if (g.kind === "erase" && g.erased.size)
      commit([{ k: "stroke.remove", ids: [...g.erased] }]);
    if (g.kind === "move" || g.kind === "resize")
      commit(
        Object.entries(ghost).map(([id, patch]) => ({
          k: "item.patch",
          id,
          patch,
        })),
      );
    if (g.kind === "marquee" && box) {
      inspect(true);
      select(
        board.items
          .filter(
            (i) =>
              i.x < box.x + box.w &&
              i.x + i.w > box.x &&
              i.y < box.y + box.h &&
              i.y + i.h > box.y,
          )
          .map((i) => i.id),
      );
    }
    if ((g.kind === "frame" || g.kind === "frameSize") && pinGhost)
      pin(pinGhost);
    move({});
    draw(null);
    erase(new Set());
    marquee(null);
  }
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = loc(e.clientX, e.clientY);
      if (
        !e.ctrlKey &&
        e.deltaMode === 0 &&
        (Math.abs(e.deltaY) < 48 || e.deltaX !== 0)
      ) {
        changeCam({
          ...camera,
          cx: camera.cx + e.deltaX / z,
          cy: camera.cy + e.deltaY / z,
          vw: size.w / z,
          vh: size.h / z,
        });
      } else zoomTo(z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.009 : 0.002)), p);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input,textarea,select,[contenteditable=true]")) {
        if (e.key === "Escape") t.blur();
        return;
      }
      const k = e.key.toLowerCase(),
        ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && k === "tab" && s.boards.length) {
        e.preventDefault();
        const current = s.boards.findIndex((b) => b.id === s.activeId());
        const next =
          (current + (e.shiftKey ? -1 : 1) + s.boards.length) % s.boards.length;
        switchBoard(s.boards[next].id);
        return;
      }
      if (!board) return;
      if (k === "escape") {
        show("");
        contextAt(null);
        setTool("select");
        select([]);
        return;
      }
      if (menu === "settings") return;
      if (ctrl) {
        if (!["z", "y", "a", "d", "0", "+", "=", "-", "tab"].includes(k))
          return;
        e.preventDefault();
        if (k === "z" || k === "y") undo(e.shiftKey || k === "y");
        if (k === "a") {
          select(board.items.map((i) => i.id));
          inspect(true);
        }
        if (k === "d") duplicate();
        if (k === "0") zoomTo(1);
        if (k === "+" || k === "=") zoomTo(z * 1.2);
        if (k === "-") zoomTo(z / 1.2);
        return;
      }
      if (k === " ") {
        space.current = true;
        e.preventDefault();
      }
      if (["v", "h", "p", "e"].includes(k))
        setTool(
          ({ v: "select", h: "hand", p: "pen", e: "eraser" } as const)[
            k as "v"
          ],
        );
      if (k === "n" || k === "t" || k === "c")
        add(
          k === "n" ? "note" : k === "t" ? "todo" : "chart",
          pointer.current || undefined,
        );
      if (k === "f") fit(e.shiftKey);
      if (k === "k") showFrame(!kframe);
      if (k === "?") show("keys");
      if (k === "delete" || k === "backspace") {
        e.preventDefault();
        remove();
      }
      if (/^[1-8]$/.test(k)) {
        inkColor(+k - 1);
        setTool("pen");
      }
      if (k === "[" || k === "]")
        inkSize(clamp(brush + (k === "]" ? 1 : -1), 1, 24));
      if (k.startsWith("arrow")) {
        e.preventDefault();
        const n = e.shiftKey ? 10 : 1;
        commit(
          picked
            .filter((i) => !i.locked)
            .map((i) => ({
              k: "item.patch",
              id: i.id,
              patch: {
                x: i.x + (k === "arrowright" ? n : k === "arrowleft" ? -n : 0),
                y: i.y + (k === "arrowdown" ? n : k === "arrowup" ? -n : 0),
              },
            })),
        );
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === " ") space.current = false;
    };
    const paste = (e: ClipboardEvent) => {
      if (
        (e.target as HTMLElement)?.closest(
          "textarea,input,select,[contenteditable=true]",
        )
      )
        return;
      const data = e.clipboardData;
      if (data?.files.length) {
        e.preventDefault();
        void upload(data.files, pointer.current || undefined);
      } else if (data?.getData("text/plain")) {
        e.preventDefault();
        add(
          "note",
          pointer.current || undefined,
          data.getData("text/plain").slice(0, 20000),
        );
      }
    };
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", up);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", up);
      window.removeEventListener("paste", paste);
    };
  });
  if (!board || !settings)
    return <div class="loading">Connecting to board server…</div>;
  const toggle = (name: string) => {
    show(menu === name ? "" : name);
    ask("");
    contextAt(null);
  };
  const submit = (f: () => Promise<unknown>) =>
    void f().catch((e) => tell(e.message));
  const tools = [
    ["select", "Select (V)", MousePointer2],
    ["hand", "Hand (H)", Hand],
    ["pen", "Pen (P)", PenLine],
    ["eraser", "Eraser (E)", Eraser],
  ] as const;
  const creates = [
    ["note", "Note", StickyNote],
    ["todo", "Todo", ListChecks],
    ["chart", "Chart", ChartNoAxesCombined],
  ] as const;
  const display = s.displays[0]?.screen,
    fc =
      pinGhost ||
      (settings.kiosk.mode === "pinned"
        ? settings.kiosk.pinned?.camera
        : camera),
    rect =
      display && fc
        ? frame(fc, display.w, display.h, settings.kiosk.fit)
        : null;
  // Draw display guides in screen pixels so zoom changes only their position and extent.
  const guide = rect && {
    x: size.w / 2 + (rect.x - camera.cx) * z,
    y: size.h / 2 + (rect.y - camera.cy) * z,
    w: rect.w * z,
    h: rect.h * z,
  };
  const previewW = display?.w || 1920,
    previewH =
      (display?.h || 1016) +
      Math.min(previewW / 1920, (display?.h || 1016) / 1016) * 64;
  const drawn: Board = {
    ...board,
    items: board.items.map((i) => ({ ...i, ...ghost[i.id] }) as Item),
    strokes: [
      ...board.strokes.filter((st) => !hidden.has(st.id)),
      ...(ink ? [ink] : []),
    ],
  };
  return (
    <div class="editor">
      <header class="toolbar">
        <Brand />
        <div class="menu-anchor">
          <button class="switcher" onClick={() => toggle("boards")}>
            {board.name}
            <ChevronDown />
          </button>
          {menu === "boards" && (
            <div class="popover boards">
              <strong>Boards</strong>
              {s.boards.map((b) => (
                <div
                  class="board-row"
                  key={b.id}
                  draggable={renameId!==b.id}
                  onDragStart={(e) =>
                    e.dataTransfer?.setData("application/x-board-id", b.id)
                  }
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = e.dataTransfer?.getData(
                      "application/x-board-id",
                    );
                    if (id && id !== b.id)
                      submit(() =>
                        api("/api/boards/" + id, "PATCH", {
                          position: s.boards.indexOf(b),
                        }),
                      );
                  }}
                >
                  {renameId===b.id?<input aria-label="Board name" maxLength={60} autoFocus defaultValue={b.name}
                   onFocus={e=>e.currentTarget.select()}
                   onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();if(e.key==="Escape"){e.currentTarget.value=b.name;e.currentTarget.blur();e.stopPropagation()}}}
                   onBlur={e=>{const name=e.currentTarget.value.trim();rename("");if(name&&name!==b.name)submit(()=>api("/api/boards/"+b.id,"PATCH",{name}))}}/>
                   :<button class={b.id===board.id?"current":""}
                     onClick={e=>{clearTimeout(boardClick.current);if(e.detail===0)switchBoard(b.id);else boardClick.current=setTimeout(()=>switchBoard(b.id),240)}}
                     onDblClick={()=>{clearTimeout(boardClick.current);rename(b.id)}}>{b.name}</button>}
                  <Btn label="Rename board" click={()=>{clearTimeout(boardClick.current);rename(b.id)}}>
                    <PenLine />
                  </Btn>
                  <button
                    onClick={() =>
                      confirm === b.id
                        ? submit(() => api("/api/boards/" + b.id, "DELETE"))
                        : ask(b.id)
                    }
                  >
                    {confirm === b.id ? "Delete?" : <X />}
                  </button>
                </div>
              ))}
              <button
                onClick={() => {
                  submit(async()=>{
                   const created=await api<Board>("/api/boards","POST",{name:"Board "+(s.boards.length+1)});
                   switchBoard(created.id);show("boards");rename(created.id);
                  });
                }}
              >
                <Plus />
                New board
              </button>
            </div>
          )}
        </div>
        <div class="tools">
          {tools.map(([k, label, Icon]) => (
            <Btn
              key={k}
              label={label}
              active={tool === k}
              click={() => setTool(k)}
            >
              <Icon />
            </Btn>
          ))}
        </div>
        <div class="creation">
          {creates.map(([type, name, Icon]) => (
            <Btn key={type} label={"Add " + name} click={() => add(type)}>
              <Icon />
              <span>{name}</span>
            </Btn>
          ))}
          <Btn label="Add image" click={() => file.current?.click()}>
            <ImagePlus />
            <span>Image</span>
          </Btn>
        </div>
        <div class="menu-anchor">
          <Btn label="More actions" click={() => toggle("more")}>
            <MoreHorizontal />
          </Btn>
          {menu === "more" && (
            <div class="popover">
              {(
                [
                  "note",
                  "todo",
                  "chart",
                  "heading",
                  "clock",
                  "countdown",
                  "stat",
                ] as const
              ).map((t) => (
                <button onClick={() => add(t)}>
                  {t[0].toUpperCase() + t.slice(1)}
                </button>
              ))}
              <button onClick={() => file.current?.click()}>
                Upload image
              </button>
              <button
                onClick={() => {
                  show("");
                  submit(async () => {
                    if (!navigator.clipboard?.read) {
                      tell("Press Ctrl+V to paste");
                      return;
                    }
                    const bits = await navigator.clipboard.read();
                    for (const bit of bits) {
                      const mime = bit.types.find((t) =>
                        t.startsWith("image/"),
                      );
                      if (mime) {
                        const blob = await bit.getType(mime);
                        await upload([
                          new File([blob], "clipboard", { type: mime }),
                        ]);
                        return;
                      }
                      if (bit.types.includes("text/plain")) {
                        const txt = await (
                          await bit.getType("text/plain")
                        ).text();
                        add("note", undefined, txt.slice(0, 20000));
                        return;
                      }
                    }
                  });
                }}
              >
                Paste
              </button>
              <button
                onClick={() => {
                  if (confirm === "ink") {
                    commit([
                      {
                        k: "stroke.remove",
                        ids: board.strokes.map((st) => st.id),
                      },
                    ]);
                    show("");
                  } else ask("ink");
                }}
              >
                {confirm === "ink" ? "Clear all ink?" : "Clear ink"}
              </button>
              <button onClick={() => toggle("views")}>Saved views</button>
              <button onClick={() => toggle("keys")}>Keyboard shortcuts</button>
            </div>
          )}
          {menu === "views" && (
            <div class="popover">
              <strong>Saved views</strong>
              {board.bookmarks.map((b) => (
                <div class="board-row">
                  <button
                    onClick={() => {
                      changeCam(b.camera);
                      show("");
                    }}
                  >
                    {b.name}
                  </button>
                  <Btn
                    label="Remove view"
                    click={() => commit([{ k: "bookmark.remove", id: b.id }])}
                  >
                    <X />
                  </Btn>
                </div>
              ))}
              <button
                onClick={() => {
                  const name = prompt(
                    "View name",
                    "View " + (board.bookmarks.length + 1),
                  );
                  if (name)
                    commit([
                      {
                        k: "bookmark.add",
                        bookmark: { id: uid(), name, camera },
                      },
                    ]);
                }}
              >
                <Bookmark />
                Save current view
              </button>
            </div>
          )}
        </div>
        <div class="history">
          <Btn label="Undo" click={() => undo()}>
            <Undo2 />
          </Btn>
          <Btn label="Redo" click={() => undo(true)}>
            <Redo2 />
          </Btn>
        </div>
        <div class="spacer" />
        <div class="menu-anchor">
          <Btn label="Kiosk status" click={() => toggle("kiosk")}>
            <Monitor />
            <span class="wide">
              {display ? display.w + "×" + display.h : "No kiosk"}
            </span>
          </Btn>
          {menu === "kiosk" && (
            <div class="popover right">
              {s.displays.map((d) => (
                <small>
                  {d.screen?.w} × {d.screen?.h}
                </small>
              ))}
              <a href="/view" target="_blank" rel="noreferrer">
                Open kiosk view
              </a>
              <button
                onClick={() => s.send({ t: "ctl", action: "reloadKiosk" })}
              >
                Reload kiosk
              </button>
              <button onClick={() => showFrame(!kframe)}>
                {kframe ? "Hide" : "Show"} kiosk frame
              </button>
              <button onClick={() => pin()}>Send my view to kiosk</button>
              <button
                onClick={() => {
                  see(!preview);
                  show("");
                }}
              >
                Toggle preview
              </button>
            </div>
          )}
        </div>
        <button
          class={"live " + (settings.kiosk.mode === "follow" ? "" : "pinned")}
          onClick={toggleLive}
        >
          <i />
          {!s.connected
            ? "Reconnecting"
            : settings.kiosk.mode === "follow"
              ? "Live"
              : "Pinned"}
        </button>
        <Btn label="Settings" click={() => toggle("settings")}>
          <Gear />
        </Btn>
      </header>
      {tool === "pen" && (
        <div class="inktools">
          {Array.from({ length: 8 }, (_, i) => (
            <button
              aria-label={"Pen colour " + (i + 1)}
              class={i === color ? "swatch active" : "swatch"}
              style={{ background: "var(--t" + i + ")" }}
              onClick={() => inkColor(i)}
            />
          ))}
          <Btn
            label="Thinner pen"
            click={() => inkSize(Math.max(1, brush - 1))}
          >
            <Minus />
          </Btn>
          {brush}
          <Btn
            label="Thicker pen"
            click={() => inkSize(Math.min(24, brush + 1))}
          >
            <Plus />
          </Btn>
        </div>
      )}
      <main class="workspace">
        <div
          class={"viewport " + tool}
          ref={area}
          onPointerDown={start}
          onPointerMove={track}
          onPointerUp={end}
          onPointerCancel={end}
          onPointerLeave={() => {
            pointer.current = null;
          }}
          onDblClick={(e) => {
            if (!(e.target as HTMLElement).closest("[data-id],button,input"))
              add("note", point(loc(e.clientX, e.clientY)));
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            if (e.dataTransfer?.files.length) {
              e.preventDefault();
              void upload(
                e.dataTransfer.files,
                point(loc(e.clientX, e.clientY)),
              );
            }
          }}
          onContextMenu={(e) => {
            const id = (e.target as HTMLElement).closest<HTMLElement>(
              "[data-id]",
            )?.dataset.id;
            if (id) {
              e.preventDefault();
              select([id]);
              contextAt({ x: e.clientX, y: e.clientY });
            }
          }}
        >
          <BoardCanvas
            hour12={settings.kiosk.hud.hour12}
            board={drawn}
            camera={camera}
            readOnly={false}
            selected={selected}
            patch={patch}
            onAction={(id, action) => {
              const item = board.items.find((i) => i.id === id);
              if (!item) return;
              if (action === "duplicate")
                commit([
                  {
                    k: "item.add",
                    item: {
                      ...item,
                      id: uid(),
                      x: item.x + 24,
                      y: item.y + 24,
                    },
                  },
                ]);
              else if (!item.locked) commit([{ k: "item.remove", id }]);
            }}
          >
            {box && (
              <div
                class="marquee"
                style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
              />
            )}
          </BoardCanvas>
            {guide &&
              kframe &&
              (settings.kiosk.mode !== "pinned" ||
                settings.kiosk.pinned?.boardId === board.id) && (
                <div
                  class={
                    "kframe " +
                    (settings.kiosk.mode === "pinned" ? "editable" : "")
                  }
                  data-frame
                  style={{
                    left: guide.x,
                    top: guide.y,
                    width: guide.w,
                    height: guide.h,
                  }}
                >
                  <span style={{left: Math.max(6, 6-guide.x), top: Math.max(6, 6-guide.y)}}>Kiosk view</span>
                  {["nw", "ne", "sw", "se"].map((pos) => (
                    <i data-frame-resize={pos} class={"pin-" + pos} />
                  ))}
                </div>
              )}

        </div>
        {picked.length > 1 && inspector && (
          <aside aria-label="Card inspector" class={"inspector " + inspectorPlacement}>
            <div class="panel-head">
              <strong>{picked.length} selected</strong>
              <Btn label="Close inspector" click={() => inspect(false)}><X /></Btn>
            </div>
            <div class="swatches">
              {Array.from({ length: 8 }, (_, color) => (
                <button
                  class="swatch"
                  aria-label={"Colour " + (color + 1)}
                  style={{ background: "var(--t" + color + ")" }}
                  onClick={() =>
                    commit(
                      picked
                        .filter((i) => !i.locked)
                        .map((i) => ({
                          k: "item.patch",
                          id: i.id,
                          patch: { color },
                        })),
                    )
                  }
                />
              ))}
            </div>
            <label>
              Align cards
              <select
                value=""
                onChange={(e) => {
                  const direction = e.currentTarget.value,
                    axis = ["Left", "Centre", "Right"].includes(direction)
                      ? "x"
                      : "y",
                    extent = axis === "x" ? "w" : "h",
                    fraction = ["Centre", "Middle"].includes(direction)
                      ? 0.5
                      : ["Right", "Bottom"].includes(direction)
                        ? 1
                        : 0;
                  const coords = picked.map(
                    (i) => i[axis] + fraction * i[extent],
                  );
                  const target =
                    fraction === 0
                      ? Math.min(...coords)
                      : fraction === 1
                        ? Math.max(...coords)
                        : (Math.max(...coords) + Math.min(...coords)) / 2;
                  commit(
                    picked
                      .filter((i) => !i.locked)
                      .map((i) => ({
                        k: "item.patch",
                        id: i.id,
                        patch: { [axis]: target - fraction * i[extent] },
                      })),
                  );
                }}
              >
                <option value="" disabled>
                  Choose alignment
                </option>
                {["Left", "Centre", "Right", "Top", "Middle", "Bottom"].map(
                  (a) => (
                    <option>{a}</option>
                  ),
                )}
              </select>
            </label>
            {(["x", "y"] as const).map((axis) => (
              <button
                onClick={() => {
                  const sorted = picked
                    .filter((i) => !i.locked)
                    .sort((a, b) => a[axis] - b[axis]);
                  if (sorted.length < 3) return;
                  const step =
                    (sorted.at(-1)![axis] - sorted[0][axis]) /
                    (sorted.length - 1);
                  commit(
                    sorted.slice(1, -1).map((i, n) => ({
                      k: "item.patch",
                      id: i.id,
                      patch: { [axis]: sorted[0][axis] + step * (n + 1) },
                    })),
                  );
                }}
              >
                Distribute {axis === "x" ? "horizontally" : "vertically"}
              </button>
            ))}
            <button onClick={remove}>
              <Trash2 />
              Delete selected cards
            </button>
          </aside>
        )}
        {one && inspector && (
          <aside aria-label="Card inspector" class={"inspector " + inspectorPlacement}>
            <div class="panel-head">
              <strong>{one.type[0].toUpperCase() + one.type.slice(1)}</strong>
              <Btn label="Close inspector" click={() => inspect(false)}>
                <X />
              </Btn>
            </div>
            <div class="swatches">
              {Array.from({ length: 8 }, (_, i) => (
                <button
                  title={"Colour " + (i + 1)}
                  class={"swatch " + (one.color === i ? "active" : "")}
                  style={{ background: "var(--t" + i + ")" }}
                  onClick={() => patch(one.id, { color: i })}
                />
              ))}
            </div>
            <div class="numbers">
              {(["x", "y", "w", "h"] as const).map((k) => (
                <label>
                  {k.toUpperCase()}
                  <input
                    type="number"
                    value={Math.round(one[k])}
                    onChange={(e) =>
                      patch(one.id, { [k]: Number(e.currentTarget.value) })
                    }
                  />
                </label>
              ))}
            </div>
            <div class="actionrow">
              <Btn
                label="Lock or unlock"
                click={() => patch(one.id, { locked: !one.locked })}
              >
                {one.locked ? <Lock /> : <Unlock />}
              </Btn>
              <Btn
                label="Bring to front"
                click={() => commit([{ k: "item.front", id: one.id }])}
              >
                <ArrowUp />
              </Btn>
              <Btn
                label="Send to back"
                click={() => commit([{ k: "item.back", id: one.id }])}
              >
                <ArrowDown />
              </Btn>
              <Btn label="Duplicate" click={duplicate}>
                <Copy />
              </Btn>
              <Btn label="Delete" click={remove}>
                <Trash2 />
              </Btn>
            </div>
            {one.type === "chart" && (
              <ChartEditor
                config={one.config}
                onChange={(config) => patch(one.id, { config })}
              />
            )}
            {one.type === "note" && (
              <label>
                Text size
                <select
                  value={one.fontSize || 16}
                  onChange={(e) =>
                    patch(one.id, { fontSize: +e.currentTarget.value })
                  }
                >
                  {[12, 14, 16, 20, 28].map((v) => (
                    <option>{v}</option>
                  ))}
                </select>
              </label>
            )}
            {one.type === "heading" && (
              <>
                <label>
                  Heading size
                  <select
                    value={one.size}
                    onChange={(e) =>
                      patch(one.id, { size: +e.currentTarget.value })
                    }
                  >
                    {[24, 32, 48, 72].map((v) => (
                      <option>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Alignment
                  <select
                    value={one.align}
                    onChange={(e) =>
                      patch(one.id, { align: e.currentTarget.value })
                    }
                  >
                    {["left", "center", "right"].map((v) => (
                      <option>{v}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {(one.type === "clock" || one.type === "countdown") && (
              <label>
                Label
                <input
                  value={one.label || ""}
                  onChange={(e) =>
                    patch(one.id, { label: e.currentTarget.value })
                  }
                />
              </label>
            )}
            {one.type === "clock" && (
              <>
                <label>
                  Time zone
                  <input
                    value={one.tz || ""}
                    placeholder="System time zone"
                    onChange={(e) =>
                      patch(one.id, { tz: e.currentTarget.value || null })
                    }
                  />
                </label>
                <label>
                  Style
                  <select
                    value={one.style}
                    onChange={(e) =>
                      patch(one.id, { style: e.currentTarget.value })
                    }
                  >
                    <option>digital</option>
                    <option>analog</option>
                  </select>
                </label>
                {(["seconds", "hour12"] as const).map((k) => (
                  <label>
                    <input
                      type="checkbox"
                      checked={one[k] ?? settings.kiosk.hud.hour12}
                      onChange={e => patch(one.id, { [k]: k === "hour12" && e.currentTarget.checked === settings.kiosk.hud.hour12 ? null : e.currentTarget.checked })}
                    />
                    {k === "seconds" ? "Show seconds" : "12-hour format"}
                  </label>
                ))}
              </>
            )}
            {one.type === "countdown" && (
              <label>
                Target time
                <input
                  type="datetime-local"
                  value={new Date(
                    Date.parse(one.targetIso) -
                      new Date(one.targetIso).getTimezoneOffset() * 60000,
                  )
                    .toISOString()
                    .slice(0, 16)}
                  onChange={(e) => {
                    if (e.currentTarget.value)
                      patch(one.id, {
                        targetIso: new Date(
                          e.currentTarget.value,
                        ).toISOString(),
                      });
                  }}
                />
              </label>
            )}
          </aside>
        )}
      </main>
      <footer class="status">
        <span>
          <Layers />
          {board.items.length} cards <b>·</b> {board.strokes.length} strokes
        </span>
        <span class="hint">
          {toast || "V move · P pen · E erase · N note · T todo · F fit"}
        </span>
        {!leader && s.leader && (
          <button onClick={take}>
            Kiosk follows {s.leader.name} · Take over
          </button>
        )}
        <div class="zoom">
          <Btn label="Zoom out" click={() => zoomTo(z / 1.25)}>
            <Minus />
          </Btn>
          <button onClick={() => zoomTo(1)}>{Math.round(z * 100)}%</button>
          <Btn label="Zoom in" click={() => zoomTo(z * 1.25)}>
            <Plus />
          </Btn>
          <Btn label="Fit board" click={() => fit()}>
            <Maximize />
          </Btn>
          <Btn label="Preview kiosk" click={() => see(!preview)}>
            <Eye />
          </Btn>
          <Btn label="Saved views" click={() => toggle("views")}>
            <Bookmark />
          </Btn>
        </div>
      </footer>
      {preview && (
        <div class="preview">
          <div>
            <Monitor />
            Kiosk preview
            <Btn label="Close preview" click={() => see(false)}>
              <X />
            </Btn>
          </div>
          <div
            class="preview-screen"
            style={{ height: (320 * previewH) / previewW }}
          >
            <iframe
              src="/view?preview=1"
              title="Kiosk preview"
              style={{
                width: previewW,
                height: previewH,
                transform: "scale(" + 320 / previewW + ")",
              }}
            />
          </div>
        </div>
      )}
      {context && one && (
        <div
          class="popover context"
          style={{
            left: Math.min(context.x, innerWidth - 190),
            top: Math.min(context.y, innerHeight - 210),
          }}
        >
          {one.type === "image" && (
            <>
              <a
                target="_blank"
                href={
                  one.assetId === "workbenchdemo"
                    ? "/demo.webp"
                    : "/assets/" + board.id + "/" + one.assetId + "?original=1"
                }
              >
                Open original
              </a>
              <button
                onClick={() =>
                  submit(async () => {
                    const res = await fetch(
                      one.assetId === "workbenchdemo"
                        ? "/demo.webp"
                        : "/assets/" + board.id + "/" + one.assetId,
                    );
                    const bmp = await createImageBitmap(await res.blob());
                    const c = document.createElement("canvas");
                    c.width = bmp.width;
                    c.height = bmp.height;
                    c.getContext("2d")!.drawImage(bmp, 0, 0);
                    const blob = await new Promise<Blob>((ok, no) =>
                      c.toBlob((v) => (v ? ok(v) : no(Error("Copy failed")))),
                    );
                    await navigator.clipboard.write([
                      new ClipboardItem({ "image/png": blob }),
                    ]);
                    contextAt(null);
                  })
                }
              >
                Copy image
              </button>
            </>
          )}
          <button
            onClick={() => {
              commit([{ k: "item.front", id: one.id }]);
              contextAt(null);
            }}
          >
            Bring to front
          </button>
          <button
            onClick={() => {
              commit([{ k: "item.back", id: one.id }]);
              contextAt(null);
            }}
          >
            Send to back
          </button>
          <button onClick={remove}>Delete</button>
        </div>
      )}
      {menu === "settings" && (
        <SettingsPanel
          settings={settings}
          board={board}
          boards={s.boards}
          onClose={() => show("")}
        />
      )}
      {menu === "keys" && (
        <div class="scrim">
          <section class="dialog">
            <h2>Keyboard shortcuts</h2>
            <p>V Select · H Hand · P Pen · E Eraser</p>
            <p>N Note · T Todo · C Chart · F Fit · K Kiosk frame</p>
            <p>1–8 Ink colour · [ ] Brush size</p>
            <p>Ctrl+Z Undo · Ctrl+Shift+Z Redo · Ctrl+D Duplicate</p>
            <button onClick={() => show("")}>Close</button>
          </section>
        </div>
      )}
      <input
        ref={file}
        type="file"
        hidden
        multiple
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        onChange={(e) => {
          if (e.currentTarget.files) void upload(e.currentTarget.files);
          e.currentTarget.value = "";
        }}
      />
    </div>
  );
}
render(<Entry />, document.getElementById("app")!);
