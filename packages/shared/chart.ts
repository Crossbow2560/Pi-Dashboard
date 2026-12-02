import { z } from "zod";

export const builtinKeys = [
  "pi.cpu_temp",
  "pi.cpu_load",
  "pi.mem_used",
  "pi.disk_used",
  "pi.uptime",
  "pi.net_rx",
  "pi.net_tx",
  "pi.wifi_rssi",
] as const;
export const seriesKey = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/);
export const httpSourceSchema = z.object({
  kind: z.literal("http"),
  url: z
    .string()
    .url()
    .max(2048)
    .regex(/^https?:\/\//),
  path: z.string().trim().max(200),
  intervalSec: z.number().int().min(10).max(86400),
  headers: z.record(z.string(), z.string().max(8192)).optional(),
});
export const sourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("builtin"), key: z.enum(builtinKeys) }),
  z.object({ kind: z.literal("push"), key: seriesKey }),
  httpSourceSchema,
  z.object({
    kind: z.literal("manual"),
    points: z
      .array(z.object({ x: z.string().max(120), y: z.number().finite() }))
      .max(1000),
  }),
]);
export const windowMs = {
  "5m": 300000,
  "15m": 900000,
  "1h": 3600000,
  "6h": 21600000,
  "24h": 86400000,
  "7d": 604800000,
};
export const chartTypes = [
  "line",
  "area",
  "bar",
  "donut",
  "gauge",
  "stat",
] as const;
export const chartSchema = z.object({
  title: z.string().max(120),
  type: z.enum(chartTypes),
  series: z
    .array(
      z.object({
        label: z.string().max(80),
        color: z.number().int().min(0).max(7),
        source: sourceSchema,
      }),
    )
    .min(1)
    .max(6),
  window: z.enum(["5m", "15m", "1h", "6h", "24h", "7d"]),
  unit: z.string().max(30).optional(),
  decimals: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  yMin: z.number().finite().nullish(),
  yMax: z.number().finite().nullish(),
  thresholds: z
    .object({
      warn: z.number().finite().optional(),
      crit: z.number().finite().optional(),
    })
    .optional(),
  legend: z.boolean(),
  smooth: z.boolean(),
});
export type ChartConfig = z.infer<typeof chartSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type Point = { ts: number; value: number };
export const defaultChart = (
  type: ChartConfig["type"] = "line",
): ChartConfig => ({
  title: "CPU temperature",
  type,
  series: [
    {
      label: "CPU temperature",
      color: 1,
      source: { kind: "builtin", key: "pi.cpu_temp" },
    },
  ],
  window: "1h",
  unit: "°C",
  decimals: 1,
  legend: true,
  smooth: true,
});
export function keyFor(source: Source): string {
  if (source.kind === "manual") return "";
  if (source.kind !== "http") return source.key;
  const config = JSON.stringify([
    source.url,
    source.path,
    source.intervalSec,
    Object.entries(source.headers ?? {}).sort(),
  ]);
  let a = 2166136261,
    b = 5381;
  for (const c of config) {
    a = Math.imul(a ^ c.charCodeAt(0), 16777619);
    b = Math.imul(b, 33) ^ c.charCodeAt(0);
  }
  return "http." + (a >>> 0).toString(36) + "." + (b >>> 0).toString(36);
}
