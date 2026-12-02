import { useEffect, useRef, useState } from "preact/hooks";
import {
  X,
  Plus,
  ArrowUp,
  ArrowDown,
  Download,
  Upload,
  KeyRound,
  Monitor,
  Palette,
  Archive,
  Route,
} from "lucide-preact";
import type { Board, Settings } from "../../../packages/shared";
import "./settings.css";

type Props = {
  settings: Settings;
  board: Board;
  boards: { id: string; name: string }[];
  onClose: () => void;
};
type Kiosk = Settings["kiosk"];
type Update = (value: Settings) => Settings;
type Tab = "Appearance" | "Display" | "Tour" | "Access" | "Backup";
const tabs = [
  ["Appearance", Palette],
  ["Display", Monitor],
  ["Tour", Route],
  ["Access", KeyRound],
  ["Backup", Archive],
] as const;
type Snapshot = { id: string; created_at: number };
type Token = { id: string; name: string; last_used_at: number | null };

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error || "Request failed (" + response.status + ")");
  return result;
}
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
function Toggle({
  title,
  checked,
  onChange,
}: {
  title: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label class="settings-toggle">
      {title}
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
    </label>
  );
}
function TourStep({
  step,
  boards,
  currentBoard,
  onChange,
  remove,
  up,
  down,
}: {
  step: Kiosk["tour"]["steps"][number];
  boards: Props["boards"];
  currentBoard: Board;
  onChange: (v: Kiosk["tour"]["steps"][number]) => void;
  remove: () => void;
  up?: () => void;
  down?: () => void;
}) {
  const [bookmarks, setBookmarks] = useState<Board["bookmarks"]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    if (step.boardId === currentBoard.id) setBookmarks(currentBoard.bookmarks);
    else {
      setBookmarks([]);
      request<Board>("/api/boards/" + step.boardId, {
        signal: controller.signal,
      })
        .then((b) => setBookmarks(b.bookmarks))
        .catch((err) => {
          if (!controller.signal.aborted) setError(err.message);
        });
    }
    return () => controller.abort();
  }, [step.boardId, currentBoard.id, currentBoard.bookmarks]);
  return (
    <div class="settings-step">
      <div class="settings-row">
        <label>
          Board
          <select
            value={step.boardId}
            onChange={(e) =>
              onChange({
                boardId: e.currentTarget.value,
                seconds: step.seconds,
              })
            }
          >
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Seconds
          <input
            type="number"
            required
            min={5}
            max={600}
            value={step.seconds}
            onChange={(e) => {
              if (e.currentTarget.validity.valid)
                onChange({ ...step, seconds: e.currentTarget.valueAsNumber });
            }}
          />
        </label>
      </div>
      <div class="settings-row">
        <label>
          Saved view
          <select
            value={step.bookmarkId || ""}
            onChange={(e) =>
              onChange({
                ...step,
                bookmarkId: e.currentTarget.value || undefined,
              })
            }
          >
            <option value="">Board camera</option>
            {bookmarks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <div class="settings-actions">
          <button
            type="button"
            title="Move step up"
            aria-label="Move step up"
            disabled={!up}
            onClick={up}
          >
            <ArrowUp />
          </button>
          <button
            type="button"
            title="Move step down"
            aria-label="Move step down"
            disabled={!down}
            onClick={down}
          >
            <ArrowDown />
          </button>
          <button
            type="button"
            title="Remove step"
            aria-label="Remove step"
            onClick={remove}
          >
            <X />
          </button>
        </div>
      </div>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}

export function SettingsPanel({ settings, board, boards, onClose }: Props) {
  const [tab, setTab] = useState<Tab>("Appearance");
  const [draft, setDraft] = useState(settings);
  const changes = useRef<Update[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const [tokens, setTokens] = useState<Token[]>([]),
    [tokenName, setTokenName] = useState(""),
    [secret, setSecret] = useState("");
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [confirm, setConfirm] = useState("");
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  useEffect(() => {
    setDraft(
      changes.current.reduce((state, change) => change(state), settings),
    );
  }, [settings]);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setMessage("");
    setConfirm("");
    setSecret("");
    const options = { signal: controller.signal };
    const fail = (e: Error) => {
      if (!controller.signal.aborted) setError(e.message);
    };
    if (tab === "Access")
      request<{ tokens: Token[] }>("/api/tokens", options)
        .then((r) => setTokens(r.tokens))
        .catch(fail);
    if (tab === "Backup")
      request<Snapshot[]>("/api/boards/" + board.id + "/snapshots", options)
        .then(setSnapshots)
        .catch(fail);
    return () => controller.abort();
  }, [tab, board.id]);
  function edit(change: Update) {
    changes.current.push(change);
    setDraft(change);
    setMessage("");
    setError("");
  }
  function updateKiosk<K extends keyof Kiosk>(key: K, value: Kiosk[K]) {
    edit((s) => ({ ...s, kiosk: { ...s.kiosk, [key]: value } }));
  }
  function updateGroup<
    G extends "hud" | "weather" | "night",
    K extends keyof Kiosk[G],
  >(group: G, key: K, value: Kiosk[G][K]) {
    edit((s) => ({
      ...s,
      kiosk: { ...s.kiosk, [group]: { ...s.kiosk[group], [key]: value } },
    }));
  }
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  const k = draft.kiosk;
  const steps = k.tour.steps;
  const writeSteps = (next: typeof steps) =>
    updateKiosk("tour", { steps: next, loop: true });
  const moveStep = (index: number, delta: number) => {
    const copy = [...steps];
    [copy[index], copy[index + delta]] = [copy[index + delta], copy[index]];
    writeSteps(copy);
  };
  function selectMode(mode: Kiosk["mode"]) {
    updateKiosk("mode", mode);
    if (mode === "pinned" && !k.pinned)
      updateKiosk("pinned", { boardId: board.id, camera: board.camera });
    if (mode === "tour" && !steps.length)
      writeSteps([{ boardId: board.id, seconds: 30 }]);
  }
  async function apply() {
    await run(async () => {
      const latest = await request<Settings>("/api/settings");
      const next = changes.current.reduce((s, change) => change(s), latest);
      if (next.kiosk.mode === "tour" && !next.kiosk.tour.steps.length)
        throw Error("Add a tour step before saving.");
      if (
        next.kiosk.hud.weather &&
        (next.kiosk.weather.lat == null || next.kiosk.weather.lon == null)
      )
        throw Error("Enter a latitude and longitude for weather.");
      await request("/api/settings", json("PUT", next));
      changes.current = [];
      onClose();
    });
  }
  return (
    <dialog
      ref={dialog}
      class="board-settings"
      aria-labelledby="settings-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === dialog.current && !busy) onClose();
      }}
    >
      <div class="settings-shell">
        <header>
          <h2 id="settings-title">Settings</h2>
          <button
            aria-label="Close settings"
            type="button"
            onClick={onClose}
            disabled={busy}
          >
            <X />
          </button>
        </header>
        <nav aria-label="Settings sections">
          {tabs.map(([name, Icon]) => (
            <button
              key={name}
              type="button"
              aria-current={name === tab ? "page" : undefined}
              onClick={() => setTab(name)}
              disabled={busy}
            >
              <Icon />
              {name}
            </button>
          ))}
        </nav>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void apply();
          }}
        >
          <div class="settings-content">
            <fieldset disabled={busy}>
              {tab === "Appearance" && (
                <>
                  <h3>Board theme</h3>
                  <div class="theme-list">
                    {(["midnight", "gruvbox", "daylight"] as const).map(
                      (theme) => (
                        <button
                          type="button"
                          key={theme}
                          class={"theme-option theme-" + theme}
                          aria-pressed={theme === draft.theme}
                          onClick={() => edit((s) => ({ ...s, theme }))}
                        >
                          <span class="theme-preview">
                            <i />
                            <i />
                            <i />
                          </span>
                          {theme}
                        </button>
                      ),
                    )}
                  </div>
                  <Toggle
                    title="Dot grid on kiosk"
                    checked={k.grid}
                    onChange={(v) => updateKiosk("grid", v)}
                  />
                </>
              )}
              {tab === "Display" && (
                <>
                  <h3>Kiosk view</h3>
                  <div class="settings-row">
                    <label>
                      Mode
                      <select
                        value={k.mode}
                        onChange={(e) =>
                          selectMode(e.currentTarget.value as Kiosk["mode"])
                        }
                      >
                        <option value="follow">Follow editor</option>
                        <option value="pinned">Pinned view</option>
                        <option value="tour">Board tour</option>
                      </select>
                    </label>
                    <label>
                      Fit
                      <select
                        value={k.fit}
                        onChange={(e) =>
                          updateKiosk(
                            "fit",
                            e.currentTarget.value as Kiosk["fit"],
                          )
                        }
                      >
                        <option value="contain">Contain</option>
                        <option value="fill">Fill</option>
                      </select>
                    </label>
                  </div>
                  {k.mode === "pinned" && (
                    <button
                      type="button"
                      onClick={() => {
                        updateKiosk("pinned", {
                          boardId: board.id,
                          camera: board.camera,
                        });
                        setMessage("Current view selected. Save to pin it.");
                      }}
                    >
                      Pin current view
                    </button>
                  )}
                  <h3>Display bar</h3>
                  {(
                    [
                      ["boardName", "Board name"],
                      ["clock", "Clock"],
                      ["date", "Date"],
                      ["seconds", "Seconds"],
                      ["hour12", "12-hour time"],
                      ["weather", "Weather"],
                    ] as const
                  ).map(([key, label]) => (
                    <Toggle
                      key={key}
                      title={label}
                      checked={k.hud[key]}
                      onChange={(v) => updateGroup("hud", key, v)}
                    />
                  ))}
                  <label>
                    Time zone
                    <select
                      value={k.hud.tz || ""}
                      onChange={(e) =>
                        updateGroup("hud", "tz", e.currentTarget.value || null)
                      }
                    >
                      <option value="">System time zone</option>
                      {Array.from(
                        new Set([
                          "UTC",
                          ...(k.hud.tz ? [k.hud.tz] : []),
                          ...Intl.supportedValuesOf("timeZone"),
                        ]),
                      ).map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                  {k.hud.weather && (
                    <div class="settings-row">
                      {(["lat", "lon"] as const).map((key) => (
                        <label key={key}>
                          {key === "lat" ? "Latitude" : "Longitude"}
                          <input
                            type="number"
                            step="any"
                            required
                            min={key === "lat" ? -90 : -180}
                            max={key === "lat" ? 90 : 180}
                            value={k.weather[key] ?? ""}
                            onInput={(e) =>
                              updateGroup(
                                "weather",
                                key,
                                Number.isFinite(e.currentTarget.valueAsNumber)
                                  ? e.currentTarget.valueAsNumber
                                  : null,
                              )
                            }
                          />
                        </label>
                      ))}
                      <label>
                        Unit
                        <select
                          value={k.weather.unit}
                          onChange={(e) =>
                            updateGroup(
                              "weather",
                              "unit",
                              e.currentTarget.value as "C" | "F",
                            )
                          }
                        >
                          <option value="C">°C</option>
                          <option value="F">°F</option>
                        </select>
                      </label>
                    </div>
                  )}
                  <h3>Screen care</h3>
                  <Toggle
                    title="Shift display bar pixels"
                    checked={k.pixelShift}
                    onChange={(v) => updateKiosk("pixelShift", v)}
                  />
                  <Toggle
                    title="Reload daily at 04:00"
                    checked={k.dailyReload}
                    onChange={(v) => updateKiosk("dailyReload", v)}
                  />
                  <Toggle
                    title="Dim at night"
                    checked={k.night.enabled}
                    onChange={(v) => updateGroup("night", "enabled", v)}
                  />
                  {k.night.enabled && (
                    <>
                      <div class="settings-row">
                        {(["start", "end"] as const).map((key) => (
                          <label key={key}>
                            {key === "start" ? "From" : "Until"}
                            <input
                              type="time"
                              required
                              value={k.night[key]}
                              onChange={(e) =>
                                updateGroup("night", key, e.currentTarget.value)
                              }
                            />
                          </label>
                        ))}
                      </div>
                      <label>
                        Dim level · {Math.round(k.night.dim * 100)}%
                        <input
                          type="range"
                          min={0}
                          max={95}
                          value={Math.round(k.night.dim * 100)}
                          onInput={(e) =>
                            updateGroup(
                              "night",
                              "dim",
                              e.currentTarget.valueAsNumber / 100,
                            )
                          }
                        />
                      </label>
                    </>
                  )}
                </>
              )}
              {tab === "Tour" && (
                <>
                  <h3>Board tour</h3>
                  <Toggle
                    title="Run tour on kiosk"
                    checked={k.mode === "tour"}
                    onChange={(v) => selectMode(v ? "tour" : "follow")}
                  />
                  {steps.map((step, index) => (
                    <TourStep
                      key={index}
                      step={step}
                      boards={boards}
                      currentBoard={board}
                      onChange={(v) =>
                        writeSteps(steps.map((s, i) => (i === index ? v : s)))
                      }
                      remove={() =>
                        writeSteps(steps.filter((_, i) => i !== index))
                      }
                      up={index ? () => moveStep(index, -1) : undefined}
                      down={
                        index + 1 < steps.length
                          ? () => moveStep(index, 1)
                          : undefined
                      }
                    />
                  ))}
                  <button
                    type="button"
                    disabled={steps.length >= 100}
                    onClick={() =>
                      writeSteps([...steps, { boardId: board.id, seconds: 30 }])
                    }
                  >
                    <Plus />
                    Add step
                  </button>
                </>
              )}
              {tab === "Access" && (
                <>
                  <h3>Push API tokens</h3>
                  <p>Use a token to send measurements to a chart.</p>
                  <div class="settings-row">
                    <label>
                      Token name
                      <input
                        value={tokenName}
                        maxLength={60}
                        onInput={(e) => setTokenName(e.currentTarget.value)}
                        placeholder="Weather station"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={!tokenName.trim()}
                      onClick={() =>
                        run(async () => {
                          const token = await request<{
                            id: string;
                            name: string;
                            token: string;
                          }>(
                            "/api/tokens",
                            json("POST", { name: tokenName.trim() }),
                          );
                          setSecret(token.token);
                          setTokenName("");
                          setTokens((old) => [
                            {
                              id: token.id,
                              name: token.name,
                              last_used_at: null,
                            },
                            ...old,
                          ]);
                        })
                      }
                    >
                      <Plus />
                      Create
                    </button>
                  </div>
                  {secret && (
                    <label>
                      Copy this token now. It is shown once.
                      <input
                        class="settings-secret"
                        readOnly
                        value={secret}
                        onFocus={(e) => e.currentTarget.select()}
                      />
                    </label>
                  )}
                  {tokens.map((t) => (
                    <div class="settings-list-row" key={t.id}>
                      <span>
                        {t.name}
                        <small>
                          {t.last_used_at
                            ? "Last used " +
                              new Date(t.last_used_at).toLocaleString()
                            : "Unused"}
                        </small>
                      </span>
                      <button
                        type="button"
                        class="danger"
                        onClick={() => {
                          if (confirm !== t.id) {
                            setConfirm(t.id);
                            return;
                          }
                          void run(async () => {
                            await request("/api/tokens/" + t.id, {
                              method: "DELETE",
                            });
                            setTokens((old) =>
                              old.filter((v) => v.id !== t.id),
                            );
                            setSecret("");
                            setConfirm("");
                            setMessage("Token revoked.");
                          });
                        }}
                      >
                        {confirm === t.id ? "Confirm revoke" : "Revoke"}
                      </button>
                    </div>
                  ))}
                </>
              )}
              {tab === "Backup" && (
                <>
                  <h3>Board archive</h3>
                  <p>
                    Export all boards, settings, and images in one ZIP file.
                  </p>
                  <a
                    class="settings-button"
                    href="/api/export"
                    download="rpi-board.zip"
                  >
                    <Download />
                    Export ZIP
                  </a>
                  <div class="settings-import">
                    <label>
                      Import archive
                      <input
                        type="file"
                        accept=".zip,application/zip"
                        onChange={(e) => {
                          setFile(e.currentTarget.files?.[0] || null);
                          setConfirm("");
                        }}
                      />
                    </label>
                    {file && (
                      <button
                        type="button"
                        class={confirm === "import" ? "danger" : ""}
                        onClick={() => {
                          if (confirm !== "import") {
                            setConfirm("import");
                            return;
                          }
                          void run(async () => {
                            const data = new FormData();
                            data.append("file", file);
                            await request("/api/import", {
                              method: "POST",
                              body: data,
                            });
                            changes.current = [];
                            onClose();
                          });
                        }}
                      >
                        <Upload />
                        {confirm === "import"
                          ? "Confirm replacement"
                          : "Import ZIP"}
                      </button>
                    )}
                    {confirm === "import" && (
                      <small>
                        Importing replaces all boards, images and settings.
                      </small>
                    )}
                  </div>
                  <h3>Snapshots · {board.name}</h3>
                  {!snapshots.length && (
                    <p>
                      No snapshots yet. Changed boards are saved every 15
                      minutes.
                    </p>
                  )}
                  {snapshots.map((s) => (
                    <div class="settings-list-row" key={s.id}>
                      <time dateTime={new Date(s.created_at).toISOString()}>
                        {new Date(s.created_at).toLocaleString()}
                      </time>
                      <button
                        type="button"
                        onClick={() => {
                          if (confirm !== s.id) {
                            setConfirm(s.id);
                            return;
                          }
                          void run(async () => {
                            await request(
                              "/api/boards/" +
                                board.id +
                                "/snapshots/" +
                                s.id +
                                "/restore",
                              { method: "POST" },
                            );
                            setConfirm("");
                            setMessage("Board restored.");
                          });
                        }}
                      >
                        {confirm === s.id ? "Replace board?" : "Restore"}
                      </button>
                    </div>
                  ))}
                </>
              )}
            </fieldset>
          </div>
          <footer>
            {(message || error) && (
              <output
                role={error ? "alert" : "status"}
                class={error ? "error" : ""}
              >
                {error || message}
              </output>
            )}
            <div class="settings-actions">
              <button type="button" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button class="primary" type="submit" disabled={busy}>
                Save settings
              </button>
            </div>
          </footer>
        </form>
      </div>
    </dialog>
  );
}
