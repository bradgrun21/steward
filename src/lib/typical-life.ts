// Typical service life by kind of equipment. These are industry rules of
// thumb (the sort of medians ASHRAE and reserve studies publish), not a
// promise for any one model: care, hours of use and climate move them a lot.
// Free and instant, so nothing is looked up online. Pure.

type Rule = { match: RegExp; years: number; what: string };

// first match wins, so the specific kinds come before the general ones
const RULES: Rule[] = [
  { match: /chiller/, years: 23, what: "a chiller" },
  { match: /cooling tower/, years: 20, what: "a cooling tower" },
  { match: /boiler/, years: 25, what: "a boiler" },
  { match: /furnace/, years: 18, what: "a furnace" },
  { match: /air handler|\bahu\b/, years: 20, what: "an air handler" },
  { match: /mini[- ]?split|ductless/, years: 15, what: "a mini-split" },
  { match: /heat pump/, years: 15, what: "a heat pump" },
  { match: /roof ?top|\brtu\b|package(d)? unit/, years: 15, what: "a rooftop unit" },
  { match: /exhaust fan|ventilat/, years: 20, what: "an exhaust fan" },
  { match: /thermostat/, years: 15, what: "a thermostat" },
  { match: /condens|split system|air condition|\ba\/?c\b/, years: 15, what: "an air conditioner" },
  { match: /tankless/, years: 20, what: "a tankless water heater" },
  { match: /water heater/, years: 12, what: "a tank water heater" },
  { match: /backflow/, years: 20, what: "a backflow preventer" },
  { match: /fountain|bottle filler/, years: 10, what: "a drinking fountain" },
  { match: /ice (machine|maker)/, years: 8, what: "an ice machine" },
  { match: /walk[- ]?in/, years: 15, what: "a walk-in cooler or freezer" },
  { match: /refrigerator|fridge|reach[- ]?in|freezer|cooler/, years: 12, what: "a commercial refrigerator" },
  { match: /dish ?washer|dish machine/, years: 10, what: "a commercial dishwasher" },
  { match: /\bhood\b/, years: 20, what: "a kitchen hood" },
  { match: /range|oven|fryer|griddle|steamer|kettle/, years: 15, what: "commercial cooking equipment" },
  { match: /generator/, years: 25, what: "a standby generator" },
  { match: /switchgear|transformer|electrical panel|breaker panel|panel ?board/, years: 30, what: "electrical distribution gear" },
  { match: /exit sign|emergency light/, years: 10, what: "emergency lighting" },
  { match: /fire alarm/, years: 15, what: "a fire alarm panel" },
  { match: /sprinkler/, years: 40, what: "a sprinkler system" },
  { match: /extinguisher/, years: 12, what: "a fire extinguisher" },
  { match: /\baed\b|defibrillator/, years: 8, what: "an AED" },
  { match: /projector/, years: 7, what: "a projector" },
  { match: /camera|display|screen|\btv\b|led wall|video/, years: 8, what: "video equipment" },
  { match: /speaker|amplifier|mixer|console|sound|audio|microphone/, years: 12, what: "audio equipment" },
  { match: /lighting|light fixture|\bled\b/, years: 15, what: "light fixtures" },
  { match: /elevator|\blift\b/, years: 25, what: "an elevator" },
  { match: /irrigation/, years: 20, what: "an irrigation system" },
  { match: /mower/, years: 8, what: "a mower" },
  { match: /playground/, years: 15, what: "playground equipment" },
  { match: /golf cart|utility cart/, years: 10, what: "a utility cart" },
  { match: /\bvan\b|\bbus\b|truck|vehicle/, years: 12, what: "a vehicle" },
  { match: /door operator|automatic door|gate operator/, years: 20, what: "an automatic door" },
  { match: /pump/, years: 15, what: "a pump" },
  { match: /\bfan\b/, years: 20, what: "a fan" },
  { match: /carpet/, years: 10, what: "carpet" },
  { match: /roof/, years: 20, what: "a roof" },
];

const BY_CATEGORY: Record<string, number> = {
  HVAC: 15,
  Plumbing: 15,
  Electrical: 25,
  "Fire & life safety": 15,
  Roofing: 20,
  "Audio / video / lighting": 10,
  Kitchen: 12,
  Grounds: 10,
  Vehicles: 12,
  "Furniture & fixtures": 15,
};

export type LifeGuess = { years: number; basis: string };

/** A typical expected life for this piece of equipment, or null when there is nothing to go on. */
export function typicalLife(a: { name?: string | null; category?: string | null; model?: string | null; notes?: string | null }): LifeGuess | null {
  const text = `${a.name ?? ""} ${a.notes ?? ""}`.toLowerCase();
  const rule = RULES.find((r) => r.match.test(text));
  if (rule) return { years: rule.years, basis: `typical for ${rule.what}` };
  const years = a.category ? BY_CATEGORY[a.category] : undefined;
  return years ? { years, basis: `typical for ${a.category} equipment` } : null;
}
