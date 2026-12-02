import type { Camera } from "./model";
export const clamp = (x: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, x));
export function zoom(
  c: Camera,
  w: number,
  h: number,
  fit: "contain" | "fill" = "contain",
) {
  return clamp(
    (fit === "fill" ? Math.max : Math.min)(
      Math.max(1, w) / Math.max(1e-9, c.vw),
      Math.max(1, h) / Math.max(1e-9, c.vh),
    ),
    0.02,
    16,
  );
}
export function world(c: Camera, w: number, h: number, x: number, y: number) {
  const z = zoom(c, w, h);
  return { x: c.cx + (x - w / 2) / z, y: c.cy + (y - h / 2) / z };
}
export function screen(c: Camera, w: number, h: number, x: number, y: number) {
  const z = zoom(c, w, h);
  return { x: w / 2 + (x - c.cx) * z, y: h / 2 + (y - c.cy) * z };
}
export function frame(
  c: Camera,
  w: number,
  h: number,
  fit: "contain" | "fill",
) {
  const z = zoom(c, w, h, fit);
  return { x: c.cx - w / (2 * z), y: c.cy - h / (2 * z), w: w / z, h: h / z };
}
