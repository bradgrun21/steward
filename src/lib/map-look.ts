// How a piece of equipment reads on the map: a small picture for what it is,
// and the number that's actually painted on it ("1" on each of three buildings).

export const MAP_ICONS = [
  { icon: "❄️", name: "Cooling" },
  { icon: "🔥", name: "Heating" },
  { icon: "💨", name: "Fan or vent" },
  { icon: "💧", name: "Water" },
  { icon: "🚰", name: "Plumbing" },
  { icon: "⚡", name: "Electrical" },
  { icon: "💡", name: "Lighting" },
  { icon: "🧯", name: "Fire safety" },
  { icon: "🚨", name: "Alarm" },
  { icon: "🛗", name: "Elevator" },
  { icon: "🚪", name: "Door or gate" },
  { icon: "🔊", name: "Sound and video" },
  { icon: "📡", name: "Network" },
  { icon: "🍳", name: "Kitchen" },
  { icon: "🧊", name: "Refrigeration" },
  { icon: "🔧", name: "Other" },
] as const;

/** Keeps a typed label short enough to fit in a pin. */
export function cleanLabel(raw: string): string | null {
  const v = raw.trim().replace(/\s+/g, " ").slice(0, 5);
  return v || null;
}

/** Accepts one emoji (or a couple of characters), nothing longer. */
export function cleanIcon(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const first = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(v)][0]?.segment ?? "";
  return first.length <= 16 && /\p{Extended_Pictographic}/u.test(first) ? first : null;
}

/** What goes inside the pin. */
export function pinText(n: number, label?: string | null, icon?: string | null): string {
  return `${icon ?? ""}${label ?? n}`;
}
