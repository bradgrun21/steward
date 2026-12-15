import type { LocationOption } from "@/lib/queries";

/**
 * The choices for a location drop-down, grouped under each building so a long
 * list reads as "building, then its rooms" instead of one run of names.
 */
export function LocationOptions({ locations }: { locations: LocationOption[] }) {
  const byName = (a: LocationOption, b: LocationOption) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const ids = new Set(locations.map((l) => l.id));
  const tops = locations.filter((l) => !l.parentId).sort(byName);
  // rooms whose building isn't in this list (a list of one building's rooms, say)
  const loose = locations.filter((l) => l.parentId && !ids.has(l.parentId)).sort(byName);
  return (
    <>
      {tops.map((b) => {
        const rooms = locations.filter((l) => l.parentId === b.id).sort(byName);
        if (!rooms.length) return <option key={b.id} value={b.id}>{b.name}</option>;
        return (
          <optgroup key={b.id} label={b.name}>
            <option value={b.id}>{b.name} (whole building)</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </optgroup>
        );
      })}
      {loose.map((r) => (
        <option key={r.id} value={r.id}>{tops.length ? r.label : r.name}</option>
      ))}
    </>
  );
}
