import { useEffect, useRef, useState, useCallback } from "preact/hooks";
import {
  uid,
  reduce,
  type Board,
  type Settings,
  type Camera,
  type Stroke,
  type Op,
} from "../../../packages/shared/model";
export type Display = {
  id: string;
  screen?: { w: number; h: number; dpr: number };
};
export type Summary = {
  id: string;
  name: string;
  position: number;
  itemCount: number;
};
export async function api<T>(
  url: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "Request failed");
  return data;
}
type Ephemeral = {
  camera?: Camera;
  drag?: { id: string; x: number; y: number; w?: number; h?: number };
  stroke?: Stroke;
};
export function useBoard(role: "display" | "editor") {
  const [board, setBoard] = useState<Board | null>(null),
    [settings, setSettings] = useState<Settings | null>(null),
    [boards, setBoards] = useState<Summary[]>([]),
    [connected, online] = useState(false),
    [displays, setDisplays] = useState<Display[]>([]),
    [leader, setLeader] = useState<{ id: string; name: string } | null>(null),
    [ephemeral, setEphemeral] = useState<Ephemeral>({}),
    [issue, setIssue] = useState("");
  const painted = useRef<Board | null>(null);
  const sock = useRef<WebSocket | null>(null),
    client = useRef(uid()),
    active = useRef(""),
    base = useRef(new Map<string, Board>()),
    pending = useRef(new Map<string, { boardId: string; ops: Op[] }>()),
    keys = useRef(new Set<string>()),
    cfg = useRef<Settings | null>(null);
  const send = useCallback((m: unknown) => {
    if (sock.current?.readyState === 1) sock.current.send(JSON.stringify(m));
  }, []);
  const paint = useCallback(() => {
    let b = base.current.get(active.current);
    if (b)
      for (const v of pending.current.values()) {
        if (b.id === v.boardId) b = reduce(b, v.ops).board;
      }
    painted.current = b || null;
    setBoard(painted.current);
  }, []);
  const choose = useCallback(
    (id: string) => {
      if (active.current !== id) {
        active.current = id;
        setEphemeral({});
        paint();
      }
      send({ t: "sub", boardId: id });
    },
    [paint, send],
  );
  const commit = (ops: Op[]) => {
    if (__KIOSK__) return [];
    const board = painted.current;
    if (!board || sock.current?.readyState !== 1) return [];
    const inverse = reduce(board, ops).inverse;
    const opId = uid();
    pending.current.set(opId, { boardId: board.id, ops });
    paint();
    send({ t: "op", opId, boardId: board.id, ops });
    return inverse;
  };
  useEffect(() => {
    let closed = false,
      retries = 0,
      timer: ReturnType<typeof setTimeout>;
    function applySettings(s: Settings, initialBoard?: string) {
      cfg.current = s;
      setSettings(s);
      document.documentElement.dataset.theme = s.theme;
      const key =
        role === "display" && s.kiosk.mode === "pinned"
          ? s.kiosk.pinned?.boardId
          : s.activeBoardId;
      if (
        key &&
        (!active.current || (role === "display" && s.kiosk.mode !== "tour")) &&
        key !== active.current
      ) {
        if (initialBoard === key) {
          active.current = key;
          setEphemeral({});
          paint();
        } else choose(key);
      }
    }
    function open() {
      const ws = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/ws",
      );
      sock.current = ws;
      ws.onopen = () =>
        send({
          t: "hello",
          v: 1,
          role,
          preview:
            role === "display" &&
            new URLSearchParams(location.search).get("preview") === "1",
          clientId: client.current,
          name: navigator.platform.slice(0, 50) || "Editor",
          revs: Object.fromEntries(
            [...base.current].map(([id, b]) => [id, b.rev]),
          ),
        });
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        switch (m.t) {
          case "welcome":
            retries = 0;
            online(true);
            setLeader(m.leader);
            setBoards(m.boards);
            setDisplays(m.displays);
            applySettings(m.settings, m.boardId);
            if (active.current && active.current !== m.boardId)
              choose(active.current);
            for (const [opId, v] of pending.current)
              send({ t: "op", opId, ...v });
            if (keys.current.size)
              send({ t: "series.sub", keys: [...keys.current] });
            if (role === "display" && m.serverVersion !== "1.0.0")
              location.reload();
            break;
          case "snapshot":
            base.current.set(m.board.id, m.board);
            if (m.board.id === active.current) {
              paint();
              setEphemeral({});
            }
            break;
          case "ops": {
            pending.current.delete(m.opId);
            const b = base.current.get(m.boardId);
            if (b && m.rev === b.rev + 1)
              base.current.set(b.id, { ...reduce(b, m.ops).board, rev: m.rev });
            else if (!b || b.rev < m.rev)
              send({ t: "sub", boardId: m.boardId });
            if (active.current === m.boardId) {
              setEphemeral((v) => ({
                ...v,
                drag: m.ops.some(
                  (o: Op) => o.k === "item.patch" && o.id === v.drag?.id,
                )
                  ? undefined
                  : v.drag,
                stroke: m.ops.some(
                  (o: Op) =>
                    o.k === "stroke.add" && o.stroke.id === v.stroke?.id,
                )
                  ? undefined
                  : v.stroke,
                camera: m.ops.some((o: Op) => o.k === "camera.set")
                  ? undefined
                  : v.camera,
              }));
              paint();
            }
            break;
          }
          case "eph":
            if (m.boardId === active.current)
              setEphemeral((v) => {
                if (m.kind !== "stroke") return { ...v, [m.kind]: m.data };
                const last =
                  v.stroke && v.stroke.id === m.data.id ? v.stroke.p : [];
                if (last.length !== m.data.offset) return v;
                return {
                  ...v,
                  stroke: { ...m.data, p: last.concat(m.data.p) },
                };
              });
            break;
          case "settings":
            applySettings(m.settings);
            break;
          case "boards":
            setBoards(m.boards);
            if (
              !m.boards.some((b: Summary) => b.id === active.current) &&
              m.boards.length
            )
              choose(m.boards[0].id);
            break;
          case "reject":
            pending.current.delete(m.opId);
            setIssue(m.reason);
            if (active.current) choose(active.current);
            break;
          case "kiosk":
            setDisplays(m.displays);
            break;
          case "leader":
            setEphemeral({});
            setLeader(m.leader);
            break;
          case "series":
            window.dispatchEvent(new CustomEvent("rpi-series", { detail: m }));
            break;
          case "weather":
            window.dispatchEvent(
              new CustomEvent("board-weather", { detail: m }),
            );
            break;
          case "reload":
            if (role === "display") location.reload();
            break;
        }
      };
      ws.onclose = () => {
        online(false);
        if (!closed)
          timer = setTimeout(
            open,
            [500, 1000, 2000, 5000, 8000][Math.min(retries++, 4)] *
              (0.8 + Math.random() * 0.4),
          );
      };
    }
    function seriesEvent(e: Event) {
      const detail = (e as CustomEvent<string[]>).detail;
      const sub = e.type === "rpi-series-sub";
      for (const k of detail)
        if (sub) keys.current.add(k);
        else keys.current.delete(k);
      send({ t: sub ? "series.sub" : "series.unsub", keys: detail });
    }
    window.addEventListener("rpi-series-sub", seriesEvent);
    window.addEventListener("rpi-series-unsub", seriesEvent);
    open();
    return () => {
      closed = true;
      clearTimeout(timer);
      sock.current?.close();
      window.removeEventListener("rpi-series-sub", seriesEvent);
      window.removeEventListener("rpi-series-unsub", seriesEvent);
    };
  }, [role, choose, send, paint]);
  return {
    board,
    boards,
    settings,
    displays,
    connected,
    leader,
    activeId: () => active.current,
    clientId: client.current,
    ephemeral,
    send,
    choose,
    commit,
    issue,
  };
}
