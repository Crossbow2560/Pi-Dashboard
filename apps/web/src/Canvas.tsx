import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  Check,
  Copy,
  GripVertical,
  LockKeyhole,
  Plus,
  Unlock,
  X,
} from "lucide-preact";
import {
  uid,
  type Board,
  type Camera,
  type Item,
  type Stroke,
} from "../../../packages/shared/model";
import { zoom } from "../../../packages/shared/camera";
import { Chart } from "./charts";
import "./canvas.css";

type Patch = (id: string, patch: Record<string, unknown>) => void;
type Action = (id: string, action: "duplicate" | "delete") => void;
interface Props {
  theme?: string;
  hour12: boolean;
  board: Board;
  camera: Camera;
  readOnly: boolean;
  fit?: "contain" | "fill";
  grid?: boolean;
  selected?: string[];
  patch?: Patch;
  children?: ComponentChildren;
  onAction?: Action;
}
type Todo = Extract<Item, { type: "todo" }>;
const stamp = (time: number, hour12: boolean) => {
  const d = new Date(time),
    today = new Date();
  return d.toLocaleString(
    undefined,
    d.toDateString() === today.toDateString()
      ? { hour: "2-digit", minute: "2-digit", hour12 }
      : {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12,
        },
  );
};
function Editable({
  value,
  change,
  label,
  limit,
  multiline = false,
  style,
  className = "",
  escapeCancels = false,
}: {
  value: string;
  change: (v: string) => void;
  label: string;
  limit: number;
  multiline?: boolean;
  style?: JSX.CSSProperties;
  className?: string;
  escapeCancels?: boolean;
}) {
  const input = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(),
    focused = useRef(false),
    initial = useRef(value),
    last = useRef(value);
  const valueRef = useRef(value),
    save = useRef(change);
  valueRef.current = value;
  save.current = change;
  useLayoutEffect(() => {
    if (input.current && !focused.current) input.current.value = value;
  }, [value]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  function submit(force = false) {
    clearTimeout(timer.current);
    const v = input.current?.value ?? "";
    if (force ? v !== valueRef.current : v !== last.current) {
      last.current = v;
      save.current(v);
    }
  }
  const props = {
    style,
    class: className,
    "aria-label": label,
    placeholder: label,
    maxLength: limit,
    defaultValue: value,
    onFocus: () => {
      focused.current = true;
      initial.current = input.current?.value ?? "";
      last.current = initial.current;
    },
    onInput: () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(submit, 120);
    },
    onBlur: () => {
      focused.current = false;
      submit(true);
    },
    onKeyDown: (e: JSX.TargetedKeyboardEvent<HTMLElement>) => {
      if (e.key === "Escape") {
        if (escapeCancels && input.current)
          input.current.value = initial.current;
        e.currentTarget.blur();
        e.stopPropagation();
      } else if (e.key === "Enter" && !multiline) {
        e.preventDefault();
        e.currentTarget.blur();
      }
    },
  };
  return multiline ? (
    <textarea
      {...props}
      ref={(el) => {
        input.current = el;
      }}
    />
  ) : (
    <input
      {...props}
      ref={(el) => {
        input.current = el;
      }}
    />
  );
}
function TodoBody({
  item,
  edit,
  readOnly,
}: {
  item: Todo;
  edit: (p: Record<string, unknown>) => void;
  readOnly: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null),
    dragging = useRef<string | null>(null);
  const count = item.todos.filter((t) => t.done).length;
  function update(id: string, patch: Partial<Todo["todos"][number]>) {
    edit({
      todos: item.todos.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    });
  }
  function move(from: string, to: string) {
    if (from === to) return;
    const row = item.todos.find((t) => t.id === from),
      at = item.todos.findIndex((t) => t.id === to);
    if (!row || at < 0) return;
    const rows = item.todos.filter((t) => t.id !== from);
    rows.splice(at, 0, row);
    edit({ todos: rows });
  }
  return (
    <>
      <div class="rb-todo-body">
        <div class="rb-todo-heading">
          {__KIOSK__ || readOnly ? (
            <strong>{item.title || "Todo"}</strong>
          ) : (
            <Editable
              className="rb-title-input"
              value={item.title ?? ""}
              change={(title) => edit({ title })}
              label="Todo"
              limit={500}
            />
          )}
          <small>
            {count}/{item.todos.length}
          </small>
        </div>
        <div class="rb-rows">
          {item.todos.map((t) => (
            <div
              key={t.id}
              class={"rb-row" + (t.done ? " checked" : "")}
              {...(!__KIOSK__ && !readOnly
                ? {
                    onDragOver: (e: DragEvent) => {
                      if (dragging.current) e.preventDefault();
                    },
                    onDrop: (e: DragEvent) => {
                      if (!dragging.current) return;
                      e.preventDefault();
                      e.stopPropagation();
                      move(dragging.current, t.id);
                      dragging.current = null;
                    },
                  }
                : {})}
            >
              {!__KIOSK__ && !readOnly && (
                <span
                  class="rb-row-drag"
                  title="Drag to reorder"
                  draggable
                  onDragStart={(e) => {
                    dragging.current = t.id;
                    e.dataTransfer?.setData("text/rpi-todo", t.id);
                  }}
                  onDragEnd={() => {
                    dragging.current = null;
                  }}
                >
                  <GripVertical size={12} />
                </span>
              )}
              {__KIOSK__ || readOnly ? (
                <span class={"rb-check" + (t.done ? " done" : "")}>
                  {t.done && <Check size={12} />}
                </span>
              ) : (
                <button
                  class={"rb-check" + (t.done ? " done" : "")}
                  aria-label={(t.done ? "Uncheck " : "Check ") + t.text}
                  aria-pressed={t.done}
                  onClick={() => update(t.id, { done: !t.done })}
                >
                  {t.done && <Check size={12} />}
                </button>
              )}
              {editing === t.id && !(__KIOSK__ || readOnly) ? (
                <span
                  class="rb-row-text"
                  onFocusOut={() => setEditing(null)}
                  ref={(el) => {
                    if (el && !el.contains(document.activeElement))
                      el.querySelector("input")?.focus();
                  }}
                >
                  <Editable
                    value={t.text}
                    limit={500}
                    change={(text) => update(t.id, { text })}
                    label="Todo item"
                    escapeCancels
                  />
                </span>
              ) : (
                <span
                  class="rb-row-text"
                  {...(!__KIOSK__ && !readOnly
                    ? { onDblClick: () => setEditing(t.id) }
                    : {})}
                >
                  {t.text}
                </span>
              )}
              {!__KIOSK__ && !readOnly && (
                <button
                  class="rb-row-remove"
                  title="Remove item"
                  onClick={() =>
                    edit({ todos: item.todos.filter((row) => row.id !== t.id) })
                  }
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
        </div>
        {!__KIOSK__ && !readOnly && (
          <label class="rb-add-item">
            <Plus size={14} />
            <input
              aria-label="Add item"
              placeholder="Add item"
              maxLength={500}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  const text = e.currentTarget.value.trim();
                  if (text && item.todos.length < 1000) {
                    edit({
                      todos: [...item.todos, { id: uid(), text, done: false }],
                    });
                    e.currentTarget.value = "";
                  }
                }
              }}
            />
          </label>
        )}
      </div>
      <div class="rb-progress">
        <i
          style={{
            width:
              (item.todos.length ? (count / item.todos.length) * 100 : 0) + "%",
          }}
        />
      </div>
    </>
  );
}
function ClockBody({
  item, hour12,
}: {
  item: Extract<Item, { type: "clock" | "countdown" }>;
  hour12: boolean;
}) {
  const [now, setNow] = useState(Date.now),
    tick = item.type === "countdown" || item.seconds ? 1000 : 60000;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function step() {
      setNow(Date.now());
      timer = setTimeout(step, tick - (Date.now() % tick));
    }
    step();
    return () => clearTimeout(timer);
  }, [tick]);
  let content;
  if (item.type === "countdown") {
    const s = Math.max(0, Math.ceil((Date.parse(item.targetIso) - now) / 1000));
    const hhmmss = [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60]
      .map((v) => String(v).padStart(2, "0"))
      .join(":");
    content = (
      <strong
        style={{
          fontSize: Math.min(38, item.w * 0.099),
          color: !s ? "var(--success)" : undefined,
        }}
      >
        {s ? Math.floor(s / 86400) + "d " + hhmmss : "Done"}
      </strong>
    );
  } else if (item.style === "digital") {
    const date = new Date(now);
    content = (
      <>
        <strong
          style={{
            fontSize: Math.min(
              item.h * 0.35,
              item.w / (item.seconds ? 6.8 : 4.5),
            ),
          }}
        >
          {new Intl.DateTimeFormat(undefined, {
            timeZone: item.tz ?? undefined,
            hour: "2-digit",
            minute: "2-digit",
            second: item.seconds ? "2-digit" : undefined,
            hour12: item.hour12 ?? hour12,
          }).format(date)}
        </strong>
        <span class="rb-clock-date">
          {new Intl.DateTimeFormat(undefined, {
            timeZone: item.tz ?? undefined,
            weekday: "short",
            month: "short",
            day: "numeric",
          }).format(date)}
        </span>
      </>
    );
  } else {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: item.tz ?? undefined,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(now));
    const get = (name: string) =>
      Number(parts.find((p) => p.type === name)?.value ?? 0);
    const hand = (
      degrees: number,
      len: number,
      width: number,
      color: string,
    ) => (
      <line
        x1="50"
        y1="50"
        x2="50"
        y2={50 - len}
        transform={"rotate(" + degrees + " 50 50)"}
        stroke={color}
        stroke-width={width}
        stroke-linecap="round"
      />
    );
    content = (
      <svg viewBox="0 0 100 100" class="rb-analog" aria-label="Analog clock">
        {Array.from({ length: 60 }, (_, i) => (
          <line
            x1="50"
            y1="3"
            x2="50"
            y2={i % 5 === 0 ? 10 : 6}
            transform={"rotate(" + i * 6 + " 50 50)"}
            stroke="currentColor"
            opacity={i % 5 === 0 ? 0.8 : 0.3}
            stroke-width={i % 5 === 0 ? 2 : 1}
          />
        ))}
        {hand(get("hour") * 30 + get("minute") / 2, 24, 4, "currentColor")}
        {hand(get("minute") * 6 + get("second") / 10, 35, 2.5, "currentColor")}
        {item.seconds && hand(get("second") * 6, 39, 1.4, "var(--accent)")}
        <circle cx="50" cy="50" r="3" fill="var(--accent)" />
      </svg>
    );
  }
  return (
    <div class="rb-time-body">
      {item.label && <span class="rb-time-label">{item.label}</span>}
      {content}
    </div>
  );
}
function Card({
  hour12,
  item,
  boardId,
  readOnly,
  selected,
  patch,
  onAction,
}: {
  item: Item;
  hour12: boolean;
  boardId: string;
  readOnly: boolean;
  selected: boolean;
  patch?: Patch;
  onAction?: Action;
}) {
  const edit = (values: Record<string, unknown>) => patch?.(item.id, values),
    disabled = __KIOSK__ || readOnly || item.locked === true;
  const [copied, setCopied] = useState(false),
    [missing, setMissing] = useState(false);
  const headerTitle =
    item.type === "chart" ? item.config.title : stamp(item.createdAt, hour12);
  let body;
  if (item.type === "note") {
    body = disabled ? (
      <div class="rb-note" style={{ fontSize: item.fontSize ?? 14 }}>
        {item.text}
      </div>
    ) : (
      <Editable
        multiline
        value={item.text}
        change={(text) => edit({ text })}
        limit={20000}
        className="rb-note"
        label="Type a note…"
        style={{ fontSize: item.fontSize ?? 14 }}
      />
    );
  } else if (item.type === "todo")
    body = <TodoBody item={item} edit={edit} readOnly={disabled} />;
  else if (item.type === "chart")
    body = (
      <Chart
        config={item.config}
        w={item.w - 18}
        h={item.h - 39}
        readOnly={readOnly}
      />
    );
  else if (item.type === "clock" || item.type === "countdown")
    body = <ClockBody item={item} hour12={hour12} />;
  else if (item.type === "image") {
    const src =
      item.assetId === "workbenchdemo"
        ? "/demo.webp"
        : "/assets/" + boardId + "/" + item.assetId;
    body = missing ? (
      <div class="rb-missing">Image missing</div>
    ) : (
      <img
        src={src}
        alt={
          item.assetId === "workbenchdemo"
            ? "Workbench field reference"
            : "Board image"
        }
        draggable={false}
        onError={() => setMissing(true)}
      />
    );
  } else {
    body = disabled ? (
      <div
        class="rb-heading"
        style={{ fontSize: item.size, textAlign: item.align }}
      >
        {item.text}
      </div>
    ) : (
      <Editable
        multiline
        value={item.text}
        change={(text) => edit({ text })}
        className="rb-heading"
        style={{ fontSize: item.size, textAlign: item.align }}
        limit={20000}
        label="Heading"
      />
    );
  }
  return (
    <article
      class={
        "rb-card rb-" +
        item.type +
        "-card" +
        (selected ? " rb-card-selected" : "") +
        (item.locked ? " rb-locked" : "")
      }
      data-id={item.id}
      data-type={item.type}
      data-drag={
        item.type === "image" || item.type === "heading" ? "" : undefined
      }
      style={{
        "--tint": "var(--t" + item.color + ")",
        transform: "translate3d(" + item.x + "px," + item.y + "px,0)",
        width: item.w,
        height: item.h,
        zIndex: item.z,
      }}
    >
      {item.type !== "image" && item.type !== "heading" && (
        <header class="rb-card-header" data-drag="">
          <div class="rb-card-stamp">
            {__KIOSK__ || readOnly ? (
              <span class="rb-card-tint" />
            ) : (
              <button
                class="rb-tint-hit"
                title="Cycle card colour"
                onClick={() => edit({ color: (item.color + 1) % 8 })}
              >
                <i class="rb-card-tint" />
              </button>
            )}
            <span>{headerTitle}</span>
          </div>
          {!__KIOSK__ && !readOnly && (
            <div class="rb-card-actions">
              {item.type === "todo" && item.todos.some((t) => t.done) && (
                <button
                  title="Clear completed items"
                  onClick={() =>
                    edit({ todos: item.todos.filter((t) => !t.done) })
                  }
                >
                  <Check size={12} />
                </button>
              )}
              {item.type === "note" && (
                <button
                  title="Copy text"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(item.text);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1100);
                    } catch {
                      const field = document.querySelector<HTMLTextAreaElement>(
                        '[data-id="' + item.id + '"] textarea',
                      );
                      field?.select();
                    }
                  }}
                >
                  {copied ? "Copied" : <Copy size={12} />}
                </button>
              )}
              <button
                title="Duplicate card"
                data-action="duplicate"
                onClick={
                  onAction ? () => onAction(item.id, "duplicate") : undefined
                }
              >
                <Plus size={13} />
              </button>
              <button
                title={item.locked ? "Unlock" : "Lock"}
                onClick={() => edit({ locked: !item.locked })}
              >
                {item.locked ? <LockKeyhole size={12} /> : <Unlock size={12} />}
              </button>
              <button
                title="Delete card"
                data-action="delete"
                onClick={
                  onAction ? () => onAction(item.id, "delete") : undefined
                }
              >
                <X size={13} />
              </button>
            </div>
          )}
        </header>
      )}
      {body}
      {!__KIOSK__ && !readOnly && !item.locked && (
        <>
          <i class="rb-grip" data-resize="se" />
          {selected &&
            ["nw", "ne", "sw", "se"].map((c) => (
              <i class={"rb-handle rb-" + c} data-resize={c} />
            ))}
        </>
      )}
    </article>
  );
}
function InkLayer({
  strokes,
  z,
  x,
  y,
  w,
  h,
}: {
  strokes: Stroke[];
  z: number;
  x: number;
  y: number;
  w: number;
  h: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = document.documentElement.dataset.theme;
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas || !w || !h) return;
    const ratio = Math.min(devicePixelRatio || 1, Math.sqrt(2e6 / (w * h)));
    const bw = Math.max(1, Math.floor(w * ratio)),
      bh = Math.max(1, Math.floor(h * ratio));
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    const c = canvas.getContext("2d");
    if (!c) return;
    c.resetTransform();
    c.clearRect(0, 0, bw, bh);
    c.scale(ratio, ratio);
    c.translate(x, y);
    c.scale(z, z);
    c.lineJoin = "round";
    c.lineCap = "round";
    const style = getComputedStyle(canvas),
      colors = Array.from(
        { length: 8 },
        (_, i) => style.getPropertyValue("--t" + i).trim() || "#7aa2f7",
      );
    for (const s of strokes) {
      const p = s.p;
      if (p.length < 2) continue;
      c.strokeStyle = colors[s.c];
      c.fillStyle = colors[s.c];
      c.lineWidth = s.w;
      c.beginPath();
      if (p.length === 2) {
        c.arc(p[0], p[1], s.w / 2, 0, Math.PI * 2);
        c.fill();
        continue;
      }
      c.moveTo(p[0], p[1]);
      for (let i = 2; i + 3 < p.length; i += 2)
        c.quadraticCurveTo(
          p[i],
          p[i + 1],
          (p[i] + p[i + 2]) / 2,
          (p[i + 1] + p[i + 3]) / 2,
        );
      c.lineTo(p[p.length - 2], p[p.length - 1]);
      c.stroke();
    }
  }, [strokes, z, x, y, w, h, theme]);
  return (
    <canvas
      role="img"
      aria-label={strokes.length + " ink strokes"}
      ref={ref}
      class="rb-ink"
    />
  );
}
export function BoardCanvas({
  hour12,
  board,
  camera,
  readOnly,
  fit = "contain",
  grid = true,
  selected = [],
  patch,
  children,
  onAction,
}: Props) {
  const host = useRef<HTMLDivElement>(null),
    [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth,
        h = el.clientHeight;
      setSize((old) => (w === old.w && h === old.h ? old : { w, h }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const { w, h } = size,
    z = zoom(camera, w, h, fit),
    x = w / 2 - camera.cx * z,
    y = h / 2 - camera.cy * z;
  let dots = 24 * z;
  while (dots < 14) dots *= 4;
  const intersects = (i: Item) =>
    i.x + i.w >= camera.cx - (w / z) * 0.75 &&
    i.x <= camera.cx + (w / z) * 0.75 &&
    i.y + i.h >= camera.cy - (h / z) * 0.75 &&
    i.y <= camera.cy + (h / z) * 0.75;
  return (
    <div
      ref={host}
      class={
        "board-canvas" +
        (grid ? " rb-grid" : "") +
        (__KIOSK__ || readOnly ? " rb-view" : "")
      }
      style={{
        backgroundSize: dots + "px " + dots + "px",
        backgroundPosition: x - dots / 2 + "px " + (y - dots / 2) + "px",
      }}
    >
      <div
        class="board-world"
        style={{
          transform: "translate3d(" + x + "px," + y + "px,0) scale(" + z + ")",
        }}
      >
        {board.items
          .filter((i) => !readOnly || intersects(i))
          .map((item) => (
            <Card
              hour12={hour12}
              key={item.id}
              item={item}
              boardId={board.id}
              readOnly={readOnly}
              selected={selected.includes(item.id)}
              patch={patch}
              onAction={onAction}
            />
          ))}
        {children}
      </div>
      <InkLayer strokes={board.strokes} z={z} x={x} y={y} w={w} h={h} />
      {!__KIOSK__ &&
        !readOnly &&
        !board.items.length &&
        !board.strokes.length && (
          <div class="rb-empty">
            <strong>Empty board</strong>
            <span>Double-click to drop a note or drag an image here.</span>
            <small>N note · T todo · P draw · Ctrl+V paste</small>
          </div>
        )}
    </div>
  );
}
