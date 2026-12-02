import { useEffect, useState } from "preact/hooks";
import {
  keyFor,
  windowMs,
  type ChartConfig,
  type Point,
} from "../../../../packages/shared/chart";
type Reading = { points: Point[]; stale: boolean };
type Entry = {
  value: Reading;
  listeners: Set<() => void>;
  dispose: () => void;
};
const feeds = new Map<string, Entry>();
const activeKeys = new Map<string, number>();
function connection(key: string, delta: number) {
  const before = activeKeys.get(key) ?? 0,
    after = before + delta;
  if (after) activeKeys.set(key, after);
  else activeKeys.delete(key);
  if (!before || !after)
    window.dispatchEvent(
      new CustomEvent(after ? "rpi-series-sub" : "rpi-series-unsub", {
        detail: [key],
      }),
    );
}
function subscribe(key: string, range: number, update: () => void) {
  const id = key + "/" + range;
  let entry = feeds.get(id);
  if (!entry) {
    const state: Entry = {
      value: { points: [], stale: false },
      listeners: new Set(),
      dispose: () => {},
    };
    const ctrl = new AbortController();
    let pending = false,
      notifyTimer = 0,
      lastPush = 0;
    let cachedAt = 0;
    const cacheURL =
      "/__cached-series/" + encodeURIComponent(key) + "?range=" + range;
    if (__KIOSK__ && "caches" in window) {
      void caches
        .open("rpiboard-readings-v1")
        .then((c) => c.match(cacheURL))
        .then(async (res) => {
          if (!res) return;
          const cached = (await res.json()) as Reading;
          if (
            !ctrl.signal.aborted &&
            !state.value.points.length &&
            cached.points.length
          ) {
            state.value = { ...cached, stale: true };
            refresh();
          }
        })
        .catch(() => {});
    }
    function refresh() {
      if (
        __KIOSK__ &&
        "caches" in window &&
        !state.value.stale &&
        state.value.points.length &&
        Date.now() - cachedAt >= 10000
      ) {
        cachedAt = Date.now();
        const response = new Response(JSON.stringify(state.value), {
          headers: { "Content-Type": "application/json" },
        });
        void caches
          .open("rpiboard-readings-v1")
          .then((c) => c.put(cacheURL, response))
          .catch(() => {});
      }
      if (!notifyTimer)
        notifyTimer = window.setTimeout(() => {
          notifyTimer = 0;
          for (const fn of state.listeners) fn();
        }, 500);
    }
    async function fetchData() {
      if (pending || document.hidden) return;
      pending = true;
      const started = Date.now();
      try {
        const res = await fetch(
          "/api/series/" +
            encodeURIComponent(key) +
            "?from=" +
            (started - range) +
            "&points=500",
          { signal: ctrl.signal },
        );
        if (!res.ok) throw Error();
        const data: Reading = await res.json();
        if (!ctrl.signal.aborted) {
          const recent = state.value.points.filter((p) => p.ts > started);
          state.value = { ...data, points: [...data.points, ...recent] };
          refresh();
        }
      } catch {
        if (!ctrl.signal.aborted) {
          state.value = { ...state.value, stale: true };
          refresh();
        }
      } finally {
        pending = false;
      }
    }
    function accept(e: Event) {
      const data = (e as CustomEvent<{ key: string; points: Point[] }>).detail;
      if (data.key !== key) return;
      lastPush = Date.now();
      const history = new Map(state.value.points.map((p) => [p.ts, p]));
      for (const point of data.points) history.set(point.ts, point);
      const points = [...history.values()]
        .filter((p) => p.ts >= lastPush - range)
        .sort((a, b) => a.ts - b.ts);
      if (points.length > 1000) {
        void fetchData();
      }
      state.value = { points: points.slice(-2000), stale: false };
      refresh();
    }
    window.addEventListener("rpi-series", accept);
    connection(key, 1);
    const timer = window.setInterval(
      () => {
        if (Date.now() - lastPush > 12000) void fetchData();
      },
      key.startsWith("pi.") || key.startsWith("http.") ? 10000 : 1000,
    );
    state.dispose = () => {
      ctrl.abort();
      clearInterval(timer);
      clearTimeout(notifyTimer);
      window.removeEventListener("rpi-series", accept);
      connection(key, -1);
    };
    feeds.set(id, state);
    entry = state;
    void fetchData();
  }
  entry.listeners.add(update);
  return () => {
    entry.listeners.delete(update);
    if (!entry.listeners.size) {
      entry.dispose();
      feeds.delete(id);
    }
  };
}
export function useReadings(config: ChartConfig, visible: boolean): Reading[] {
  const [, render] = useState(0),
    range = windowMs[config.window];
  const keys = config.series.map((s) => keyFor(s.source)).join("|");
  useEffect(() => {
    if (!visible) return;
    const stops = Array.from(new Set(keys.split("|").filter(Boolean))).map(
      (key) => subscribe(key, range, () => render((v) => v + 1)),
    );
    return () => stops.forEach((stop) => stop());
  }, [keys, range, visible]);
  return config.series.map(({ source }) => {
    if (source.kind === "manual") {
      const points = source.points.map(({ x, y }, i) => ({
        ts:
          /^\d{4}-\d\d-\d\d/.test(x) && Number.isFinite(Date.parse(x))
            ? Date.parse(x)
            : i * 1000,
        value: y,
      }));
      return { points, stale: false };
    }
    return (
      feeds.get(keyFor(source) + "/" + range)?.value ?? {
        points: [],
        stale: false,
      }
    );
  });
}
