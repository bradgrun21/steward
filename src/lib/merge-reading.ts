// Adding what a second photo says to a form that is already part filled in.
// What's there stays: a person may have typed or corrected it. Pure.

/**
 * Which fields to change, and to what. A blank field takes the new value; notes
 * gain any new lines; everything else is left alone.
 */
export function mergeReading(current: Record<string, string>, incoming: Record<string, string>): Record<string, string> {
  const changes: Record<string, string> = {};
  for (const [name, value] of Object.entries(incoming)) {
    const next = (value ?? "").trim();
    if (!next || !(name in current)) continue;
    const have = (current[name] ?? "").trim();
    if (name === "notes") {
      const lines = have.split("\n").map((l) => l.trim().toLowerCase());
      const extra = next.split("\n").filter((l) => l.trim() && !lines.includes(l.trim().toLowerCase()));
      if (extra.length) changes[name] = [have, ...extra].filter(Boolean).join("\n");
    } else if (!have) changes[name] = next;
  }
  return changes;
}
