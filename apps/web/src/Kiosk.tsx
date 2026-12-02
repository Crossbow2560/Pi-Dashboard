/// <reference types="vite/client" />
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";
import type { Board, Camera, Settings } from "../../../packages/shared/index";
import { memo } from "preact/compat";
import { BoardCanvas } from "./Canvas";
import { useBoard } from "./sync";
import "./kiosk.css";

const DisplayCanvas = memo(BoardCanvas);
type Weather = {
  temperature: number;
  code: number;
  ts: number;
  unit?: "C" | "F";
};
type Snapshot = { board: Board; settings: Settings; weather: Weather | null };
let storePromise: Promise<IDBDatabase> | undefined;

function snapshotStore() {
  return (storePromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("rpi-board-display", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("snapshots");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

function useSnapshot(
  board: Board | null,
  settings: Settings | null,
  weather: Weather | null,
) {
  const [saved, setSaved] = useState<Snapshot | null>(null);
  useEffect(() => {
    let mounted = true;
    snapshotStore()
      .then((db) => {
        const req = db
          .transaction("snapshots")
          .objectStore("snapshots")
          .get("current");
        req.onsuccess = () => {
          if (mounted) setSaved(req.result ?? null);
        };
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);
  useEffect(() => {
    if (!board || !settings) return;
    const timer = setTimeout(() => {
      snapshotStore()
        .then((db) => {
          db.transaction("snapshots", "readwrite")
            .objectStore("snapshots")
            .put({ board, settings, weather }, "current");
        })
        .catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [board, settings, weather]);
  return saved;
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(new Date());
      timer = setTimeout(tick, 1002 - (Date.now() % 1000));
    };
    tick();
    return () => clearTimeout(timer);
  }, []);
  return now;
}

function useCamera(
  boardId: string | undefined,
  target: Camera | undefined,
  tour: boolean,
) {
  const [value, setValue] = useState<Camera | undefined>(target);
  const current = useRef(value);
  const previousBoard = useRef(boardId);
  useLayoutEffect(() => {
    if (!target) return;
    const from = current.current;
    const changedBoard = previousBoard.current !== boardId;
    previousBoard.current = boardId;
    function update(camera: Camera) {
      current.current = camera;
      setValue(camera);
    }
    if (
      !from ||
      changedBoard ||
      Math.abs(from.cx - target.cx) > 6 * from.vw ||
      Math.abs(from.cy - target.cy) > 6 * from.vh
    ) {
      update(target);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const step = (time: number) => {
      const dt = time - start;
      const t = Math.min(1, Math.max(0, dt / 1200));
      const alpha = tour ? t * t * (3 - 2 * t) : 1 - Math.exp(-dt / 80);
      if (
        (tour && t === 1) ||
        alpha > 0.9999 ||
        (from.cx === target.cx &&
          from.cy === target.cy &&
          from.vw === target.vw &&
          from.vh === target.vh)
      ) {
        update(target);
        return;
      }
      update({
        cx: from.cx + (target.cx - from.cx) * alpha,
        cy: from.cy + (target.cy - from.cy) * alpha,
        vw: from.vw * Math.pow(target.vw / from.vw, alpha),
        vh: from.vh * Math.pow(target.vh / from.vh, alpha),
      });
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [boardId, target?.cx, target?.cy, target?.vw, target?.vh, tour]);
  return value ?? target;
}

function clockParts(date: Date, hud?: Settings["kiosk"]["hud"]) {
  const options: Intl.DateTimeFormatOptions = {
    timeZone: hud?.tz || undefined,
    hourCycle: (hud?.hour12 ?? true) ? "h12" : "h23",
    hour: (hud?.hour12 ?? true) ? "numeric" : "2-digit",
    minute: "2-digit",
    second: "2-digit",
  };
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", options)
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return {
    time: parts.hour + ":" + parts.minute,
    seconds: parts.second,
    period: parts.dayPeriod,
    date: new Intl.DateTimeFormat("en-GB", {
      timeZone: options.timeZone,
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(date),
  };
}

function Diagnostics({
  board,
  connected,
  size,
}: {
  board: Board | null;
  connected: boolean;
  size: { w: number; h: number };
}) {
  const [visible, setVisible] = useState(false);
  const [stats, setStats] = useState({ fps: "…", latency: "…", temp: "…" });
  useEffect(() => {
    let taps: number[] = [];
    let timer: ReturnType<typeof setTimeout>;
    function show() {
      setVisible(true);
      clearTimeout(timer);
      timer = setTimeout(() => setVisible(false), 15000);
    }
    function key(e: KeyboardEvent) {
      if (e.key.toLowerCase() === "i") show();
    }
    function tap(e: PointerEvent) {
      if (e.clientX > 90 || e.clientY > 90) {
        taps = [];
        return;
      }
      const now = Date.now();
      taps = taps.filter((t) => now - t < 3000);
      taps.push(now);
      if (taps.length >= 5) {
        taps = [];
        show();
      }
    }
    function prevent(e: Event) {
      e.preventDefault();
    }
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", tap);
    window.addEventListener("contextmenu", prevent);
    window.addEventListener("dragstart", prevent);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", tap);
      window.removeEventListener("contextmenu", prevent);
      window.removeEventListener("dragstart", prevent);
    };
  }, []);
  useEffect(() => {
    if (!visible) return;
    const abort = new AbortController();
    const start = performance.now();
    let frames = 0,
      frame = 0;
    const measure = (time: number) => {
      frames++;
      if (time - start < 1000) frame = requestAnimationFrame(measure);
      else
        setStats((s) => ({
          ...s,
          fps: String(Math.round((frames * 1000) / (time - start))),
        }));
    };
    frame = requestAnimationFrame(measure);
    const init = { signal: abort.signal, cache: "no-store" as const };
    fetch("/api/health", init)
      .then((r) => {
        if (r.ok)
          setStats((s) => ({
            ...s,
            latency: Math.round(performance.now() - start) + " ms",
          }));
      })
      .catch(() => {});
    fetch(
      "/api/series/pi.cpu_temp?from=" + (Date.now() - 60000) + "&points=1",
      init,
    )
      .then((r) => r.json())
      .then((data) => {
        const last = (data.points ?? data).at(-1);
        setStats((s) => ({
          ...s,
          temp: Number.isFinite(last?.value)
            ? last.value.toFixed(1) + " °C"
            : "Unavailable",
        }));
      })
      .catch(() => {});
    return () => {
      abort.abort();
      cancelAnimationFrame(frame);
    };
  }, [visible]);
  if (!visible) return null;
  const values = {
    Server: location.origin,
    Screen: size.w + " × " + size.h,
    "Scale unit": Math.min(innerWidth / 1920, innerHeight / 1080).toFixed(2),
    Board: board?.id ?? "Waiting",
    Revision: board?.rev ?? "—",
    Socket: connected ? "Connected" : "Disconnected",
    Latency: stats.latency,
    FPS: stats.fps,
    "Pi temperature": stats.temp,
  };
  return (
    <aside class="kiosk-diagnostics">
      <strong>Display diagnostics</strong>
      <dl>
        {Object.entries(values).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}

export default function Kiosk() {
  const sync = useBoard("display");
  const [weather, setWeather] = useState<Weather | null>(null);
  const cache = useSnapshot(sync.board, sync.settings, weather);
  const board = sync.board ?? cache?.board ?? null;
  const settings = sync.settings ?? cache?.settings;
  const kiosk = settings?.kiosk;
  const hud = kiosk?.hud;
  const mode = kiosk?.mode ?? "follow";
  const [stepIndex, setStepIndex] = useState(0);
  const steps = kiosk?.tour?.steps;
  const step = steps?.length ? steps[stepIndex % steps.length] : undefined;
  const chooseRef = useRef(sync.choose);
  const sendRef = useRef(sync.send);
  chooseRef.current = sync.choose;
  sendRef.current = sync.send;

  useEffect(() => {
    if (!sync.connected || mode !== "tour" || !step) return;
    chooseRef.current(step.boardId);
    const timer = setTimeout(
      () => setStepIndex((i) => i + 1),
      Math.max(5, Math.min(600, step.seconds)) * 1000,
    );
    return () => clearTimeout(timer);
  }, [
    sync.connected,
    mode,
    step?.boardId,
    step?.bookmarkId,
    step?.seconds,
    stepIndex,
  ]);

  const pinned =
    mode === "pinned" && kiosk?.pinned?.boardId === board?.id
      ? kiosk?.pinned?.camera
      : undefined;
  const tourCamera =
    mode === "tour" && board?.id === step?.boardId
      ? board?.bookmarks.find((b) => b.id === step?.bookmarkId)?.camera
      : undefined;
  const camera = useCamera(
    board?.id,
    pinned ??
      tourCamera ??
      (mode === "follow" ? sync.ephemeral.camera : undefined) ??
      board?.camera,
    mode === "tour",
  );
  const displayBoard = useMemo(() => {
    if (!board) return null;
    const { drag, stroke } = sync.ephemeral;
    if (!drag && !stroke) return board;
    return {
      ...board,
      items: drag
        ? board.items.map((i) =>
            i.id === drag.id
              ? {
                  ...i,
                  x: drag.x,
                  y: drag.y,
                  w: drag.w ?? i.w,
                  h: drag.h ?? i.h,
                }
              : i,
          )
        : board.items,
      strokes:
        stroke && !board.strokes.some((s) => s.id === stroke.id)
          ? [...board.strokes, stroke]
          : board.strokes,
    };
  }, [board, sync.ephemeral.drag, sync.ephemeral.stroke]);
  const area = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout>;
    function report() {
      if (!el) return;
      const screen = {
        w: el.clientWidth,
        h: el.clientHeight,
        dpr: devicePixelRatio,
      };
      setSize(screen);
      if (sync.connected) sendRef.current({ t: "screen", screen });
    }
    report();
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(report, 300);
    });
    observer.observe(el);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [sync.connected]);
  const now = useClock();
  const [offline, setOffline] = useState<number | null>(() => Date.now());
  useEffect(() => {
    setOffline(sync.connected ? null : Date.now());
  }, [sync.connected]);
  const age = offline === null ? 0 : now.getTime() - offline;
  const lastWeather = weather ?? (!sync.connected ? cache?.weather : null);
  useEffect(() => {
    const receive = (e: Event) => {
      const data = (e as CustomEvent<Weather | null>).detail;
      setWeather(data && Number.isFinite(data.temperature) ? data : null);
    };
    window.addEventListener("board-weather", receive);
    if ("serviceWorker" in navigator && import.meta.env.PROD) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/view" })
        .then(async () => {
          const registration = await navigator.serviceWorker.ready;
          registration.active?.postMessage({
            type: "cache-display",
            urls: performance.getEntriesByType("resource").map((r) => r.name),
          });
        })
        .catch(() => {});
    }
    return () => window.removeEventListener("board-weather", receive);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = settings?.theme ?? "midnight";
  }, [settings?.theme]);
  const [shift, setShift] = useState([0, 0]);
  useEffect(() => {
    if (!(kiosk?.pixelShift ?? true)) {
      setShift([0, 0]);
      return;
    }
    const timer = setInterval(
      () => setShift([Math.random() * 12 - 6, Math.random() * 12 - 6]),
      180000,
    );
    return () => clearInterval(timer);
  }, [kiosk?.pixelShift]);
  useEffect(() => {
    if (
      (kiosk?.dailyReload ?? true) &&
      sync.connected &&
      now.getHours() === 4 &&
      now.getMinutes() === 0
    ) {
      const today = now.toDateString();
      if (sessionStorage.getItem("kiosk-last-reload") !== today) {
        sessionStorage.setItem("kiosk-last-reload", today);
        location.reload();
      }
    }
  }, [now, kiosk?.dailyReload, sync.connected]);
  const night = kiosk?.night;
  const local = [now.getHours(), now.getMinutes()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  const dim =
    night?.enabled &&
    (night.start > night.end
      ? local >= night.start || local < night.end
      : local >= night.start && local < night.end)
      ? night.dim
      : 0;
  const time = clockParts(now, hud);
  const [editorAddress, setEditorAddress] = useState(location.origin);
  useEffect(() => {
    if (board?.items.length || board?.strokes.length) return;
    const abort = new AbortController();
    fetch("/api/health", { signal: abort.signal })
      .then((r) => r.json())
      .then((data) => {
        if (typeof data.editorUrl === "string")
          setEditorAddress(data.editorUrl);
      })
      .catch(() => {});
    return () => abort.abort();
  }, [board?.id]);
  return (
    <main class="kiosk-page">
      <header class="kiosk-hud">
        <div
          class="kiosk-hud-inner"
          style={{
            transform:
              "translate(calc(var(--ku) * " +
              shift[0] +
              "),calc(var(--ku) * " +
              shift[1] +
              "))",
          }}
        >
          <div class="kiosk-name">
            <i
              style={{
                background: !sync.connected
                  ? "var(--warning)"
                  : mode === "follow"
                    ? "var(--success)"
                    : "var(--accent)",
              }}
            />
            {(hud?.boardName ?? true) && (board?.name ?? "RPi Board")}
          </div>
          {hud?.weather && lastWeather && (
            <div
              class={
                "kiosk-weather" +
                (now.getTime() - lastWeather.ts > 1800000 ? " stale" : "")
              }
            >
              {lastWeather.code === 0
                ? "☀"
                : lastWeather.code < 50
                  ? "☁"
                  : lastWeather.code < 70
                    ? "☂"
                    : "❄"}
               {Math.round(lastWeather.temperature)}°
              {lastWeather.unit ?? kiosk?.weather.unit}
              {now.getTime() - lastWeather.ts > 1800000 && (
                <small> stale</small>
              )}
            </div>
          )}
          <div class="kiosk-calendar">
            {(hud?.date ?? true) && <span>{time.date}</span>}
            {(hud?.clock ?? true) && (
              <time>
                {time.time}
                {hud?.seconds && <small>:{time.seconds}</small>}
                {(hud?.hour12 ?? true) && <small> {time.period}</small>}
              </time>
            )}
          </div>
        </div>
      </header>
      <div ref={area} class="kiosk-area">
        {displayBoard && camera && (
          <div class="kiosk-board" key={displayBoard.id}>
            <DisplayCanvas
              hour12={hud?.hour12 ?? true}
              theme={settings?.theme}
              board={displayBoard}
              camera={camera}
              readOnly
              fit={kiosk?.fit ?? "contain"}
              grid={kiosk?.grid ?? true}
            />
          </div>
        )}
        {!board && <div class="kiosk-message">Connecting to board server…</div>}
        {board && !board.items.length && !board.strokes.length && (
          <div class="kiosk-message">
            <div class="kiosk-empty">
              <img src="/api/qr.svg" alt="Editor address QR code" />
              <strong>{editorAddress}</strong>
              <span>
                Open this on your phone or computer to build your board.
              </span>
            </div>
          </div>
        )}
      </div>
      {age >= 3000 && (
        <div class="kiosk-offline">
          {age < 60000
            ? "Reconnecting…"
            : "Offline — showing last known data (since " +
              clockParts(new Date(offline!), hud).time +
              ")"}
        </div>
      )}
      <div class="kiosk-dim" style={{ opacity: dim }} />
      <Diagnostics board={board} connected={sync.connected} size={size} />
    </main>
  );
}
