// The outline of a room or area on a map picture: corner dots, each 0..1
// across and down the picture. Pure helpers, safe to use in the browser.
export type Dot = { x: number; y: number };
export const MIN_DOTS = 3;
export const MAX_DOTS = 40;

/** Reads the dots a drawing form posts. Null unless it is a usable outline. */
export function cleanArea(raw: unknown): Dot[] | null {
  let v: unknown = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(v) || v.length < MIN_DOTS || v.length > MAX_DOTS) return null;
  const out: Dot[] = [];
  for (const d of v) {
    const x = Number((d as Dot)?.x);
    const y = Number((d as Dot)?.y);
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
    out.push({ x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 });
  }
  return out;
}

/** "12.5,40 30,40 ..." for an SVG drawn 100 wide and 100 tall. */
export function svgPoints(dots: Dot[]): string {
  return dots.map((d) => `${+(d.x * 100).toFixed(2)},${+(d.y * 100).toFixed(2)}`).join(" ");
}

/** Where to put the name: the middle of the shape (falls back to the average of the dots). */
export function middle(dots: Dot[]): Dot {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < dots.length; i++) {
    const p = dots[i];
    const q = dots[(i + 1) % dots.length];
    const f = p.x * q.y - q.x * p.y;
    a += f;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = dots.length || 1;
    return { x: dots.reduce((s, d) => s + d.x, 0) / n, y: dots.reduce((s, d) => s + d.y, 0) / n };
  }
  const m = { x: cx / (3 * a), y: cy / (3 * a) };
  const xs = dots.map((d) => d.x);
  const ys = dots.map((d) => d.y);
  // an L-shaped room can put the middle outside the picture area it covers; keep it within its box
  return { x: Math.min(Math.max(m.x, Math.min(...xs)), Math.max(...xs)), y: Math.min(Math.max(m.y, Math.min(...ys)), Math.max(...ys)) };
}
