import { useState } from "preact/hooks";
import {
  Activity,
  ChartArea,
  ChartColumn,
  ChartPie,
  Gauge,
  Hash,
  Copy,
  Plus,
  X,
} from "lucide-preact";
import {
  builtinKeys,
  chartTypes,
  httpSourceSchema,
  seriesKey,
  windowMs,
  type ChartConfig,
  type Source,
} from "../../../../packages/shared/chart";
type Props = { config: ChartConfig; onChange: (config: ChartConfig) => void };
type Series = ChartConfig["series"][number];
const icons = [Activity, ChartArea, ChartColumn, ChartPie, Gauge, Hash];
const labels = ["Line", "Area", "Bar", "Donut", "Gauge", "Stat"];
const defaults: Record<Source["kind"], Source> = {
  builtin: { kind: "builtin", key: "pi.cpu_temp" },
  push: { kind: "push", key: "demo.x" },
  http: {
    kind: "http",
    url: "http://localhost:8080/api/health",
    path: "uptime",
    intervalSec: 30,
  },
  manual: {
    kind: "manual",
    points: [
      { x: "A", y: 10 },
      { x: "B", y: 20 },
    ],
  },
};
function Input({
  value,
  title,
  update,
  max = 120,
}: {
  value: string;
  title: string;
  update: (v: string) => void;
  max?: number;
}) {
  return (
    <label>
      {title}
      <input
        aria-label={title}
        value={value}
        maxLength={max}
        onChange={(e) => update(e.currentTarget.value)}
      />
    </label>
  );
}
function Numeric({
  value,
  title,
  update,
  min,
  max,
}: {
  value: number | null | undefined;
  title: string;
  update: (v: number | undefined) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label>
      {title}
      <input
        type="number"
        step="any"
        aria-label={title}
        value={value ?? ""}
        min={min}
        max={max}
        onChange={(e) => {
          const el = e.currentTarget;
          if (el.validity.valid)
            update(el.value === "" ? undefined : el.valueAsNumber);
        }}
      />
    </label>
  );
}
function SourceFields({
  source,
  change,
}: {
  source: Source;
  change: (source: Source) => void;
}) {
  const [status, setStatus] = useState(""),
    [csv, setCsv] = useState<string | null>(null);
  if (source.kind === "builtin")
    return (
      <label>
        Metric
        <select
          value={source.key}
          onChange={(e) =>
            change({
              kind: "builtin",
              key: e.currentTarget.value as typeof source.key,
            })
          }
        >
          {builtinKeys.map((k) => (
            <option value={k}>{k}</option>
          ))}
        </select>
      </label>
    );
  if (source.kind === "push") {
    const curl =
      "curl -X POST '" +
      location.origin +
      "/api/series/" +
      source.key +
      "' -H 'Authorization: Bearer <TOKEN>' -H 'Content-Type: application/json' -d '{\"value\":42}'";
    return (
      <>
        <Input
          title="Push key"
          value={source.key}
          update={(key) => {
            if (seriesKey.safeParse(key).success) {
              change({ ...source, key });
              setStatus("");
            } else
              setStatus("Use letters, numbers, dots, dashes or underscores.");
          }}
        />
        <div class="rb-curl">
          <code>{curl}</code>
          <button
            type="button"
            title="Copy command"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(curl);
                setStatus("Copied");
              } catch {
                setStatus("Select and copy the command.");
              }
            }}
          >
            <Copy size={15} />
          </button>
        </div>
        {status && <output>{status}</output>}
      </>
    );
  }
  if (source.kind === "http") {
    async function test() {
      setStatus("Testing…");
      try {
        const res = await fetch("/api/sources/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(source),
        });
        const out = await res.json();
        setStatus(res.ok ? "Value " + out.value : out.error);
      } catch {
        setStatus("Connection failed");
      }
    }
    return (
      <>
        <Input
          title="URL"
          value={source.url}
          max={2048}
          update={(url) => {
            const parsed = httpSourceSchema.safeParse({ ...source, url });
            if (parsed.success) {
              change(parsed.data);
              setStatus("");
            } else setStatus("Enter an HTTP or HTTPS URL.");
          }}
        />
        <Input
          title="JSON path"
          value={source.path}
          update={(path) => change({ ...source, path })}
        />
        <Numeric
          title="Interval (seconds)"
          min={10}
          max={86400}
          value={source.intervalSec}
          update={(v) => v && change({ ...source, intervalSec: Math.round(v) })}
        />
        <button type="button" onClick={test}>
          Test source
        </button>
        {status && <output>{status}</output>}
      </>
    );
  }
  function updatePoint(i: number, patch: { x?: string; y?: number }) {
    if (source.kind === "manual")
      change({
        ...source,
        points: source.points.map((p, j) => (i === j ? { ...p, ...patch } : p)),
      });
  }
  function importCsv() {
    if (source.kind !== "manual" || csv === null) return;
    const rows = csv
      .trim()
      .split(/\r?\n/)
      .map((line) => {
        const idx = line.lastIndexOf(",");
        return idx >= 0 && line.slice(idx + 1).trim()
          ? {
              x: line.slice(0, idx).trim(),
              y: Number(line.slice(idx + 1).trim()),
            }
          : null;
      });
    if (
      rows.length > 1000 ||
      !rows.every(
        (row) => row !== null && row.x.length <= 120 && Number.isFinite(row.y),
      )
    ) {
      setStatus("Enter up to 1,000 rows as label,value.");
      return;
    }
    change({ ...source, points: rows.filter((row) => row !== null) });
    setCsv(null);
    setStatus("");
  }
  return (
    <>
      <div class="rb-point-list">
        {source.points.map((pt, i) => (
          <div class="rb-point">
            <input
              aria-label={"Label " + (i + 1)}
              value={pt.x}
              maxLength={120}
              onChange={(e) => updatePoint(i, { x: e.currentTarget.value })}
            />
            <input
              aria-label={"Value " + (i + 1)}
              type="number"
              step="any"
              value={pt.y}
              onChange={(e) =>
                Number.isFinite(e.currentTarget.valueAsNumber) &&
                updatePoint(i, { y: e.currentTarget.valueAsNumber })
              }
            />
            <button
              type="button"
              title="Remove point"
              onClick={() =>
                change({
                  ...source,
                  points: source.points.filter((_, j) => i !== j),
                })
              }
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
      <div class="rb-actions">
        <button
          type="button"
          disabled={source.points.length >= 1000}
          onClick={() =>
            change({
              ...source,
              points: [
                ...source.points,
                { x: String(source.points.length + 1), y: 0 },
              ],
            })
          }
        >
          Add point
        </button>
        <button type="button" onClick={() => setCsv("")}>
          Paste CSV
        </button>
      </div>
      {csv !== null && (
        <>
          <textarea
            aria-label="CSV values"
            placeholder="Label,42"
            value={csv}
            onInput={(e) => setCsv(e.currentTarget.value)}
          />
          <button type="button" onClick={importCsv}>
            Apply CSV
          </button>
        </>
      )}
      {status && <output>{status}</output>}
    </>
  );
}
export function ChartEditor({ config, onChange }: Props) {
  const [tab, setTab] = useState<"Data" | "Style">("Data");
  function patch(delta: Partial<ChartConfig>) {
    onChange({ ...config, ...delta });
  }
  function updateSeries(i: number, delta: Partial<Series>) {
    patch({
      series: config.series.map((s, j) => (i === j ? { ...s, ...delta } : s)),
    });
  }
  return (
    <section class="rb-chart-editor">
      <div class="rb-tabs">
        {(["Data", "Style"] as const).map((t) => (
          <button
            type="button"
            class={tab === t ? "rb-selected" : ""}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "Data" ? (
        <>
          <div class="rb-types">
            {chartTypes.map((t, i) => {
              const Icon = icons[i];
              return (
                <button
                  type="button"
                  aria-pressed={config.type === t}
                  class={config.type === t ? "rb-selected" : ""}
                  onClick={() => patch({ type: t })}
                >
                  <Icon size={20} />
                  {labels[i]}
                </button>
              );
            })}
          </div>
          {config.series.map((s, i) => (
            <fieldset>
              <legend>Series {i + 1}</legend>
              <div class="rb-series-name">
                <button
                  class="rb-dot"
                  type="button"
                  title="Cycle series colour"
                  onClick={() => updateSeries(i, { color: (s.color + 1) % 8 })}
                  style={{
                    background:
                      "var(--t" +
                      s.color +
                      ", " +
                      [
                        "#c0caf5",
                        "#7aa2f7",
                        "#f7768e",
                        "#7f8aa3",
                        "#e0af68",
                        "#73daca",
                        "#9ece6a",
                        "#bb9af7",
                      ][s.color] +
                      ")",
                  }}
                />
                <input
                  aria-label="Series label"
                  value={s.label}
                  maxLength={80}
                  onChange={(e) =>
                    updateSeries(i, { label: e.currentTarget.value })
                  }
                />
                {config.series.length > 1 && (
                  <button
                    title="Remove series"
                    onClick={() =>
                      patch({ series: config.series.filter((_, j) => i !== j) })
                    }
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
              <label>
                Source
                <select
                  value={s.source.kind}
                  onChange={(e) =>
                    updateSeries(i, {
                      source: structuredClone(
                        defaults[e.currentTarget.value as Source["kind"]],
                      ),
                    })
                  }
                >
                  {Object.entries({
                    builtin: "Pi stat",
                    push: "Push key",
                    http: "HTTP",
                    manual: "Manual",
                  }).map(([key, label]) => (
                    <option value={key}>{label}</option>
                  ))}
                </select>
              </label>
              <SourceFields
                key={s.source.kind}
                source={s.source}
                change={(source) => updateSeries(i, { source })}
              />
            </fieldset>
          ))}
          <button
            disabled={config.series.length >= 6}
            onClick={() =>
              patch({
                series: [
                  ...config.series,
                  {
                    label: "Series " + (config.series.length + 1),
                    color: (config.series.length + 1) % 8,
                    source: defaults.builtin,
                  },
                ],
              })
            }
          >
            <Plus size={15} /> Add series
          </button>
          <label>
            Time window
            <select
              value={config.window}
              onChange={(e) =>
                patch({
                  window: e.currentTarget.value as ChartConfig["window"],
                })
              }
            >
              {Object.keys(windowMs).map((k) => (
                <option>{k}</option>
              ))}
            </select>
          </label>
        </>
      ) : (
        <>
          <Input
            title="Chart title"
            value={config.title}
            update={(title) => patch({ title })}
          />
          <Input
            title="Unit"
            max={30}
            value={config.unit ?? ""}
            update={(unit) => patch({ unit })}
          />
          <label>
            Decimals
            <select
              value={config.decimals}
              onChange={(e) =>
                patch({
                  decimals: Number(
                    e.currentTarget.value,
                  ) as ChartConfig["decimals"],
                })
              }
            >
              {[0, 1, 2, 3].map((v) => (
                <option>{v}</option>
              ))}
            </select>
          </label>
          <div class="rb-number-grid">
            <Numeric
              title="Y minimum"
              value={config.yMin}
              max={config.yMax ?? undefined}
              update={(yMin) => patch({ yMin: yMin ?? null })}
            />
            <Numeric
              title="Y maximum"
              value={config.yMax}
              min={config.yMin ?? undefined}
              update={(yMax) => patch({ yMax: yMax ?? null })}
            />
            <Numeric
              title="Warning"
              value={config.thresholds?.warn}
              update={(warn) =>
                patch({ thresholds: { ...config.thresholds, warn } })
              }
            />
            <Numeric
              title="Critical"
              value={config.thresholds?.crit}
              update={(crit) =>
                patch({ thresholds: { ...config.thresholds, crit } })
              }
            />
          </div>
          {(["legend", "smooth"] as const).map((k) => (
            <label class="rb-chk">
              <input
                type="checkbox"
                checked={config[k]}
                onChange={(e) => patch({ [k]: e.currentTarget.checked })}
              />
              {k === "legend" ? "Show legend" : "Smooth lines"}
            </label>
          ))}
        </>
      )}
    </section>
  );
}
