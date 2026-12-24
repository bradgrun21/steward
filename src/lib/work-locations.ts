import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/db";

export async function workLocations(
  db: DB,
  orgId: string,
  fd: FormData,
  editing = false,
) {
  const parsed = z
    .array(z.uuid().toLowerCase())
    .safeParse(fd.getAll("locationId").filter((v) => v !== ""));
  if (!parsed.success) return { error: "Choose valid locations." } as const;
  const ids = [...new Set(parsed.data)];
  if (!ids.length && fd.has("multipleLocations"))
    return { error: "Choose at least one location." } as const;
  if (ids.length > 1) {
    if (editing) return { error: "Choose one location when editing." } as const;
    if (
      fd.get("assetId") ||
      fd.getAll("moreAssetIds").some(Boolean) ||
      fd.get("pinMapId") ||
      fd.get("stickerPhoto")
    )
      return {
        error:
          "Equipment, inspection stickers and map pins belong to one location. Clear them or choose one location.",
      } as const;
  }
  if (ids.length) {
    const l = schema.locations;
    const rows = await db
      .select({ id: l.id })
      .from(l)
      .where(and(eq(l.orgId, orgId), inArray(l.id, ids)));
    if (rows.length !== ids.length)
      return {
        error: "A location is no longer available. Refresh and choose again.",
      } as const;
  }
  return { ids };
}
