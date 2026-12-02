import { useEffect, useRef, useState } from "preact/hooks";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import {
  type ChartConfig,
  type Point,
} from "../../../../packages/shared/chart";
import { useReadings } from "./feed";
import "./style.css";
export { ChartEditor } from "./editor";

const tints = [
  "#c0caf5",
  "#7aa2f7",
  "#f7768e",
  "#7f8aa3",
  "#e0af68",
  "#73daca",
  "#9ece6a",
  "#bb9af7",
];
export const tint = (n: number) =>
  "var(--tint-" + n + ",var(--t" + n + "," + tints[n] + "))";
type ChartProps = {
  config: ChartConfig;
  w: number;
  h: number;
  readOnly?: boolean;
};
const fmt = (value: number, c: ChartConfig) =>
  new Intl.NumberFormat(undefined, {
    minimumFractionDigits: c.decimals,
    maximumFractionDigits: c.decimals,
  }).format(value);
function plotColor(style: CSSStyleDeclaration, index: number) {
  return (
    style.getPropertyValue("--tint-" + index).trim() ||
    style.getPropertyValue("--t" + index).trim() ||
    tints[index]
  );
}
function align(readings: Point[][]): uPlot.AlignedData {
  const times = [
    ...new Set(readings.flatMap((data) => data.map((p) => p.ts))),
  ].sort((a, b) => a - b);
  return [
    times.map((t) => t / 1000),
    ...readings.map((points) => {
      const values = new Map(points.map((p) => [p.ts, p.value]));
      return times.map((t) => values.get(t) ?? null);
    }),
  ];
}
function Plot({
  config,
  w,
  h,
  readOnly,
  readings,
}: { readings: Point[][] } & ChartProps) {
  const host = useRef<HTMLDivElement>(null),
    plot = useRef<uPlot | null>(null),
    tip = useRef<HTMLOutputElement>(null);
  const data = align(readings);
  const signature = JSON.stringify({
    ...config,
    series: config.series.map((s) => [s.label, s.color, s.source.kind]),
  });
  const categories =
    config.series[0].source.kind === "manual"
      ? config.series[0].source.points.map((p) => p.x)
      : undefined;
  useEffect(() => {
    if (!host.current) return;
    const style = getComputedStyle(host.current),
      axisColor = style.getPropertyValue("--text-faint").trim() || "#798597";
    const axis: uPlot.Axis = {
      stroke: axisColor,
      font: "11px Inter, sans-serif",
      ticks: { show: false },
      grid: { stroke: "#80899924", width: 1 },
      size: 35,
      space: 50,
    };
    const series: uPlot.Series[] = [
      {},
      ...config.series.map((s): uPlot.Series => {
        const color = plotColor(style, s.color);
        return {
          label: s.label,
          stroke: color,
          width: 2,
          spanGaps: true,
          points: { show: (_u, _i, i0, i1) => i0 === i1, size: 4 },
          fill:
            config.type === "bar"
              ? color
              : config.type === "area"
                ? (u) => {
                    const { top, height } = u.bbox,
                      g = u.ctx.createLinearGradient(
                        0,
                        top,
                        0,
                        top + Math.max(1, height),
                      );
                    g.addColorStop(
                      0,
                      /^#[0-9a-f]{6}$/i.test(color) ? color + "47" : color,
                    );
                    g.addColorStop(1, "transparent");
                    return g;
                  }
                : undefined,
          paths:
            config.type === "bar"
              ? uPlot.paths.bars?.({ size: [0.8, 60], radius: 0.12 })
              : config.smooth
                ? uPlot.paths.spline?.()
                : undefined,
        };
      }),
    ];
    const u = new uPlot(
      {
        width: Math.max(120, w),
        height: Math.max(60, h),
        padding: [8, 10, 0, 0],
        scales: {
          x: { time: !categories },
          y: {
            range: (u, min, max) => {
              const lo = config.yMin ?? min,
                hi = config.yMax ?? max;
              return uPlot.rangeNum(lo, Math.max(lo + 0.001, hi), 0.08, true);
            },
          },
        },
        axes: [
          {
            ...axis,
            size: 25,
            grid: { show: false },
            space: 65,
            values: (_u, values) =>
              values.map((v) =>
                categories
                  ? (categories[v] ?? "")
                  : new Date(v * 1000).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    }),
              ),
          },
          axis,
        ],
        series,
        legend: { show: false },
        cursor: {
          show: !readOnly,
          drag: { x: false, y: false },
          points: { show: false },
        },
        hooks: {
          setCursor: [
            (u) => {
              if (!tip.current || readOnly) return;
              const index = u.cursor.idx;
              tip.current.textContent =
                index == null
                  ? ""
                  : u.series
                      .slice(1)
                      .map((s, i) => {
                        const v = u.data[i + 1][index];
                        return v == null
                          ? ""
                          : s.label +
                              " " +
                              fmt(v, config) +
                              (config.unit ?? "");
                      })
                      .filter(Boolean)
                      .join(" · ");
            },
          ],
        },
      },
      data,
      host.current,
    );
    plot.current = u;
    return () => {
      u.destroy();
      plot.current = null;
    };
  }, [
    signature,
    w,
    h,
    readOnly,
    document.documentElement.dataset.theme,
    JSON.stringify(categories),
  ]);
  useEffect(() => {
    plot.current?.setData(data);
  }, [JSON.stringify(data)]);
  return (
    <div class="rb-plot">
      <div ref={host} />
      {!readOnly && <output ref={tip} />}
    </div>
  );
}
function Legend({ config }: { config: ChartConfig }) {
  return (
    <div class="rb-legend">
      {config.series.map((s) => (
        <span>
          <i style={{ background: tint(s.color) }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}
function ringPoint(angle: number, r: number) {
  const rad = (angle * Math.PI) / 180;
  return [100 + r * Math.cos(rad), 100 + r * Math.sin(rad)].join(" ");
}
function arc(start: number, sweep: number, r: number) {
  return (
    "M " +
    ringPoint(start, r) +
    " A " +
    r +
    " " +
    r +
    " 0 " +
    (sweep > 180 ? 1 : 0) +
    " 1 " +
    ringPoint(start + sweep, r)
  );
}
export function Chart({ config, w, h, readOnly = false }: ChartProps) {
  const host = useRef<HTMLDivElement>(null),
    [visible, setVisible] = useState(true);
  useEffect(() => {
    if (!host.current || !readOnly) return;
    const obs = new IntersectionObserver((entries) =>
      setVisible(entries[0].isIntersecting),
    );
    obs.observe(host.current);
    return () => obs.disconnect();
  }, [readOnly]);
  const readings = useReadings(config, visible),
    data = readings.map((r) => r.points);
  const latest = data.map((points) => points.at(-1)?.value ?? 0),
    first = data[0],
    value = latest[0],
    color = tint(config.series[0].color);
  const displayColor =
    config.thresholds?.crit != null && value >= config.thresholds.crit
      ? "var(--danger,#f7768e)"
      : config.thresholds?.warn != null && value >= config.thresholds.warn
        ? "var(--warning,#e0af68)"
        : color;
  const legend = config.legend && !["gauge", "stat"].includes(config.type);
  let drawing;
  if (!visible) drawing = null;
  else if (!data.some((a) => a.length))
    drawing = <span class="rb-chart-empty">No data yet</span>;
  else if (config.type === "gauge") {
    const min = config.yMin ?? 0,
      max = config.yMax ?? Math.max(100, value),
      sweep = 270 * Math.min(1, Math.max(0, (value - min) / (max - min || 1)));
    drawing = (
      <svg
        class="rb-ring"
        viewBox="0 6 200 175"
        role="img"
        aria-label={config.title + " " + fmt(value, config)}
      >
        <path
          d={arc(135, 270, 76)}
          fill="none"
          stroke="var(--surface-3,#2a303a)"
          stroke-width="13"
          stroke-linecap="round"
        />
        {sweep > 0 && (
          <path
            d={arc(135, sweep, 76)}
            fill="none"
            stroke={displayColor}
            stroke-width="13"
            stroke-linecap="round"
          />
        )}
        <text x="100" y="102" class="rb-big">
          {fmt(value, config)}
        </text>
        <text x="100" y="125" class="rb-muted">
          {config.unit}
        </text>
        <text x="43" y="176" class="rb-muted">
          {min}
        </text>
        <text x="157" y="176" class="rb-muted">
          {max}
        </text>
      </svg>
    );
  } else if (config.type === "donut") {
    const total = latest.reduce((a, b) => a + Math.max(0, b), 0);
    let start = -90;
    drawing = (
      <svg
        class="rb-ring"
        viewBox="0 0 200 200"
        role="img"
        aria-label={"Total " + fmt(total, config)}
      >
        <circle
          cx="100"
          cy="100"
          r="76"
          fill="none"
          stroke="var(--surface-3,#2a303a)"
          stroke-width="14"
        />
        {latest.map((v, i) => {
          const portion = total ? (Math.max(0, v) / total) * 360 : 0,
            at = start;
          start += portion;
          return (
            portion > 2 && (
              <path
                d={arc(at, portion - 2, 76)}
                fill="none"
                stroke={tint(config.series[i].color)}
                stroke-width="14"
              />
            )
          );
        })}
        <text x="100" y="101" class="rb-big">
          {fmt(total, config)}
        </text>
        <text x="100" y="124" class="rb-muted">
          {config.unit || "Total"}
        </text>
      </svg>
    );
  } else if (config.type === "stat") {
    const vs = first.map((p) => p.value),
      lo = Math.min(...vs),
      hi = Math.max(...vs),
      delta = value - (vs[0] ?? value);
    drawing = (
      <div class="rb-stat">
        <strong
          style={{
            fontSize: Math.min(h * 0.38, w * 0.22),
            color: displayColor,
          }}
        >
          {fmt(value, config)} <small>{config.unit}</small>
        </strong>
        <span>{config.series[0].label}</span>
        <em
          style={{
            color:
              delta >= 0 ? "var(--success,#9ece6a)" : "var(--danger,#f7768e)",
          }}
        >
          {delta >= 0 ? "▲" : "▼"} {fmt(Math.abs(delta), config)}
        </em>
        <svg
          width="100%"
          height="28%"
          viewBox="0 0 100 30"
          preserveAspectRatio="none"
        >
          <polyline
            points={vs
              .map(
                (v, i) =>
                  (i / Math.max(1, vs.length - 1)) * 100 +
                  "," +
                  (28 - ((v - lo) / (hi - lo || 1)) * 26),
              )
              .join(" ")}
            fill="none"
            stroke={color}
            stroke-width="1.5"
            vector-effect="non-scaling-stroke"
          />
        </svg>
      </div>
    );
  } else if (
    config.type === "bar" &&
    config.series.every((s) => s.source.kind === "manual")
  ) {
    const labels = [
      ...new Set(
        config.series.flatMap((s) =>
          s.source.kind === "manual" ? s.source.points.map((p) => p.x) : [],
        ),
      ),
    ];
    const ww = Math.max(100, w - 16),
      hh = Math.max(60, h - (legend ? 30 : 4)),
      group = ww / Math.max(1, labels.length),
      bar = Math.max(1, (group - 6) / config.series.length);
    const values = config.series.flatMap((s) =>
        s.source.kind === "manual" ? s.source.points.map((p) => p.y) : [],
      ),
      lo = Math.min(0, ...values),
      hi = Math.max(0, ...values);
    const y = (v: number) => 15 + ((hi - v) / (hi - lo || 1)) * (hh - 40);
    drawing = (
      <svg width="100%" height={hh} viewBox={"0 0 " + ww + " " + hh}>
        {config.series.map(
          (s, j) =>
            s.source.kind === "manual" &&
            s.source.points.map((p) => {
              const x = group * labels.indexOf(p.x) + 3 + j * bar;
              return (
                <g>
                  <rect
                    x={x}
                    y={Math.min(y(0), y(p.y))}
                    width={bar}
                    height={Math.abs(y(0) - y(p.y))}
                    rx="3"
                    fill={tint(s.color)}
                  />
                  <text x={x + bar / 2} y={y(p.y) - 3} class="rb-muted">
                    {fmt(p.y, config)}
                  </text>
                </g>
              );
            }),
        )}
        {labels.map((label, i) => (
          <text x={(i + 0.5) * group} y={hh - 3} class="rb-muted">
            {label}
          </text>
        ))}
      </svg>
    );
  } else
    drawing = (
      <Plot
        config={config}
        w={w}
        h={h - (legend ? 25 : 0)}
        readOnly={readOnly}
        readings={data}
      />
    );
  return (
    <div ref={host} class="rb-chart" style={{ width: w, height: h }}>
      {drawing}
      {visible && legend && data.some((a) => a.length) && (
        <Legend config={config} />
      )}
      {readings.some((r) => r.stale) && <small class="rb-stale">● stale</small>}
    </div>
  );
}
