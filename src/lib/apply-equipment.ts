import type { Asset } from "@/db/schema";
import type { Finding } from "./equipment";

export type Applied = {
  run: string;
  index: number;
  topic: Finding["topic"];
  note: string;
  url: string;
  date: string;
  price?: Finding["price"];
  pdf?: string;
};

export function planChanges(
  asset: Pick<Asset, "estimatedOriginalCents" | "replacementCost" | "appliedResearch">,
  run: string,
  date: string,
  findings: Finding[],
  selected: number[],
  files: Record<number, string> = {},
) {
  const chosen = new Set(selected);
  if (!chosen.size || [...chosen].some((i) => !Number.isInteger(i) || i < 0 || i >= findings.length))
    throw new Error("Invalid selection");
  const changes: Partial<Pick<Asset, "estimatedOriginalCents" | "replacementCost">> = {};
  const appliedResearch = asset.appliedResearch.filter((a) => a.run !== run || !chosen.has(a.index));
  for (const index of chosen) {
    const { topic, note, url, price } = findings[index];
    if (price) {
      if (!Number.isSafeInteger(price.cents) || price.cents < 100 || price.cents > 2147483647)
        throw new Error("Invalid price");
      if (price.period === "Original") {
        if (changes.estimatedOriginalCents !== undefined) throw new Error("Choose one original estimate");
        changes.estimatedOriginalCents = price.cents;
      } else {
        if (changes.replacementCost !== undefined) throw new Error("Choose one replacement estimate");
        changes.replacementCost = Math.round(price.cents / 100);
      }
    }
    const old = asset.appliedResearch.find((a) => a.run === run && a.index === index);
    appliedResearch.push({ run, index, date, topic, note, url, price, pdf: old?.pdf ?? files[index] });
  }
  return { ...changes, appliedResearch };
}

// Depreciation is for planning only. The replacement forecast still uses today's cost.
export function planningBasis(asset: Pick<Asset, "purchaseCost" | "estimatedOriginalCents" | "replacementCost">) {
  if (asset.purchaseCost !== null) return asset.purchaseCost;
  return asset.estimatedOriginalCents === null ? asset.replacementCost : asset.estimatedOriginalCents / 100;
}
