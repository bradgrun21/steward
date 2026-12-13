/**
 * The kinds of thing marked on the shutoffs and safety layer. The short code
 * is what shows on the pin, so someone in a hurry can spot "W" for water
 * without reading a list.
 */
export const SAFETY_KINDS = [
  { id: "water", name: "Water shutoff", code: "W" },
  { id: "gas", name: "Gas shutoff", code: "G" },
  { id: "electric", name: "Electrical panel or disconnect", code: "E" },
  { id: "extinguisher", name: "Fire extinguisher", code: "FE" },
  { id: "alarm", name: "Fire alarm panel", code: "FA" },
  { id: "sprinkler", name: "Sprinkler valve or riser", code: "SP" },
  { id: "aed", name: "AED", code: "AED" },
  { id: "firstaid", name: "First aid kit", code: "+" },
  { id: "roof", name: "Roof access", code: "RA" },
  { id: "keys", name: "Key box", code: "K" },
  { id: "other", name: "Other", code: "!" },
] as const;

export type SafetyKind = (typeof SAFETY_KINDS)[number];

export function safetyKind(id: string): SafetyKind {
  return SAFETY_KINDS.find((k) => k.id === id) ?? SAFETY_KINDS[SAFETY_KINDS.length - 1];
}
