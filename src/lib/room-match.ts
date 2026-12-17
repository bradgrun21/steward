// Works out which rooms an event uses from what its calendar entry says.
// A room is found by its name or any of its nicknames, as whole words.

export type RoomName = { id: string; name: string; parentId: string | null; aliases: string[] };
/** A named set of rooms; naming it means all of them. */
export type GroupName = { id: string; name: string; aliases: string[]; roomIds: string[] };
export type RoomMatch = { ids: string[]; unsure: string[] };

/** Lower case, words only: "Rm. 104 – 1st Grade" becomes "rm 104 1st grade". */
export function plain(s: string): string {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;|&/gi, " and ")
    .toLowerCase()
    .replace(/['’]/g, "") // "Children's" and "Childrens" are the same name
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Nicknames typed one per line or separated by commas. */
export function parseAliases(text: string): string[] {
  const out: string[] = [];
  for (const a of text.split(/[\n,;]+/).map((x) => x.trim().slice(0, 60)).filter((x) => plain(x).length >= 2)) {
    if (!out.some((o) => plain(o) === plain(a))) out.push(a);
  }
  return out.slice(0, 12);
}

export function matchRooms(texts: string[], rooms: RoomName[], sets: GroupName[] = []): RoomMatch {
  const hay = ` ${plain(texts.join(" \n "))} `;
  type Hit = { id: string; needle: string; at: number; end: number };
  const hits: Hit[] = [];
  for (const r of rooms) {
    for (const needle of new Set([r.name, ...r.aliases].map(plain).filter((n) => n.length >= 2))) {
      for (let at = hay.indexOf(` ${needle} `); at >= 0; at = hay.indexOf(` ${needle} `, at + 1)) hits.push({ id: r.id, needle, at: at + 1, end: at + 1 + needle.length });
    }
  }
  // a group is found the same way; its id stands in for its rooms until the end
  const groupOf = new Map(sets.map((g) => [`group:${g.id}`, g]));
  for (const g of sets) {
    for (const needle of new Set([g.name, ...g.aliases].map(plain).filter((n) => n.length >= 2))) {
      for (let at = hay.indexOf(` ${needle} `); at >= 0; at = hay.indexOf(` ${needle} `, at + 1)) hits.push({ id: `group:${g.id}`, needle, at: at + 1, end: at + 1 + needle.length });
    }
  }
  // "Kids Lobby" must not also count as "Lobby": a name inside a longer matched name is dropped
  const kept = hits.filter((h) => !hits.some((o) => o.needle.length > h.needle.length && o.at <= h.at && o.end >= h.end));
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const ids = new Set<string>();
  const unsure = new Set<string>();
  const groups = new Map<string, Set<string>>();
  for (const h of kept) groups.set(h.needle, (groups.get(h.needle) ?? new Set()).add(h.id));
  const named = new Set(kept.map((h) => h.id));
  for (const [needle, set] of groups) {
    // a group's name wins over a room that happens to share it
    const asGroups = [...set].filter((id) => groupOf.has(id));
    if (asGroups.length) {
      for (const g of asGroups) for (const id of groupOf.get(g)!.roomIds) if (byId.has(id)) ids.add(id);
      continue;
    }
    if (set.size === 1) {
      ids.add([...set][0]);
      continue;
    }
    // the same room name in two buildings: the building has to be named too
    const withBuilding = [...set].filter((id) => {
      const p = byId.get(id)?.parentId;
      return p && named.has(p);
    });
    if (withBuilding.length) withBuilding.forEach((id) => ids.add(id));
    else unsure.add(needle);
  }
  // a building named only to say where its rooms are isn't itself the room in use
  for (const id of [...ids]) {
    const r = byId.get(id);
    if (r && !r.parentId && [...ids].some((o) => byId.get(o)?.parentId === id)) ids.delete(id);
    if (r && !r.parentId && [...unsure].length && rooms.some((o) => o.parentId === id && [...groups.keys()].some((n) => unsure.has(n) && groups.get(n)!.has(o.id)))) ids.delete(id);
  }
  return { ids: [...ids], unsure: [...unsure] };
}
