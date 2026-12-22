import { z } from "zod";

export const kinds = ["round", "long", "chair", "stage", "service", "label"] as const;
export type Kind = typeof kinds[number];
export const names: Record<Kind, string> = { round: "Round tables", long: "Rectangular tables", chair: "Chairs", stage: "Stage sections", service: "Serving stations", label: "Labels" };
export const dimensions: Record<Kind, [number, number]> = { round: [124, 124], long: [160, 104], chair: [36, 36], stage: [200, 70], service: [138, 56], label: [150, 36] };
const piece = z.object({
  kind: z.enum(kinds), x: z.number().min(0).max(960), y: z.number().min(0).max(640), angle: z.number().int().min(0).max(359),
  seats: z.number().int().min(0).max(12), scale: z.number().min(.5).max(2), text: z.string().max(30)
});
export type Piece = z.infer<typeof piece>;
export const drawing = z.object({ name: z.string().trim().min(1).max(90), pieces: z.array(piece).min(1).max(400) });
export type RoomLayout = z.infer<typeof drawing> & { version: string; floor?: { storedName: string; filename: string } };
export function fit(p: Piece, snap = false): Piece {
  const [w, h] = dimensions[p.kind];
  const a = p.angle * Math.PI / 180;
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const bound = (v: number, size: number, limit: number) => Math.max(size, Math.min(limit - size, snap ? Math.round(v / 10) * 10 : Math.round(v)));
  return { ...p, x: bound(p.x, (w * c + h * s) * p.scale / 2, 960), y: bound(p.y, (w * s + h * c) * p.scale / 2, 640) };
}
export function materials(pieces: Piece[]) {
  const totals = { round: 0, long: 0, chair: 0, stage: 0, service: 0, label: 0 };
  for (const p of pieces) {
    totals[p.kind]++;
    if (p.kind === "round" || p.kind === "long") totals.chair += p.seats;
  }
  return kinds.filter(k => k !== "label" && totals[k] > 0).map(k => ({ kind: k, name: names[k], quantity: totals[k] }));
}
export function make(kind: Kind, x: number, y: number): Piece {
  return fit({ kind, x, y, angle: 0, scale: 1, seats: kind === "round" ? 8 : kind === "long" ? 6 : 0, text: kind === "label" ? "Entrance" : "" });
}
export function preset(type: "banquet" | "rows") {
  const pieces = [make("stage", 480, 60), make("service", 100, 56)];
  if (type === "banquet") {
    for (let j = 0; j < 3; j++)for (let i = 0; i < 4; i++)pieces.push(make("round", 135 + i * 230, 196 + j * 165));
  } else {
    for (let j = 0; j < 7; j++)for (let i = 0; i < 12; i++)pieces.push(make("chair", 98 + i * 62 + (i >= 6 ? 82 : 0), 160 + j * 66));
  }
  return pieces;
}
export function attachLayout(details: { layout?: RoomLayout; files?: NonNullable<RoomLayout["floor"]>[] }, layout: RoomLayout) {
  details.layout = layout;
  if (layout.floor && !details.files?.some(f => f.storedName === layout.floor!.storedName)) details.files = [...details.files ?? [], layout.floor];
}
