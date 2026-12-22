type Level = { key: string; label: string; kind: "type" | "building" };
type Bucket<T> = Level & { items: T[] };
type Site = { id: string; name: string; parentId: string | null };
type Unit = { category: string; locationId: string | null };

function buckets<T>(items: T[], by: (item: T) => Level) {
  const groups = new Map<string, Bucket<T>>();
  for (const item of items) {
    const level = by(item);
    const group = groups.get(level.key);
    if (group) group.items.push(item);
    else groups.set(level.key, { ...level, items: [item] });
  }
  // Keep "No location set" last, even when some buildings sort after N.
  return [...groups.values()].sort((a, b) =>
    Number(!a.key) - Number(!b.key) || a.label.localeCompare(b.label, undefined, { numeric: true }));
}

// Group the already filtered equipment. A room and its building share a branch.
// Use IDs so that two sites with the same display name never share a count.
export function groupEquipment<T extends Unit>(items: T[], locations: ReadonlyMap<string, Site>, buildingFirst: boolean) {
  function site(item: T): Level {
    const room = item.locationId ? locations.get(item.locationId) : null;
    const building = room?.parentId ? locations.get(room.parentId) : room;
    return { kind: "building", key: building?.id ?? "", label: building?.name || "No location set" };
  }
  const type = (item: T): Level => ({ kind: "type", key: item.category, label: item.category });
  return buckets(items, buildingFirst ? site : type).map(({ items, ...level }) => ({
    ...level, count: items.length, children: buckets(items, buildingFirst ? type : site),
  }));
}
