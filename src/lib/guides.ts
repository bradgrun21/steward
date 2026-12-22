import { z } from "zod";

export const targetRef = z.object({ type: z.enum(["location", "asset"]), id: z.uuid() });
export type TargetRef = z.infer<typeof targetRef>;
export type GuideTarget = TargetRef & { name: string; context: string; locationId: string; buildingId: string };

export const draftFields = z.object({
  kind: z.enum(["procedure", "troubleshooting"]),
  title: z.string().trim().max(100),
  when: z.string().trim().max(240),
  steps: z.array(z.string().trim().max(400)).max(15),
  success: z.string().trim().max(240),
  stop: z.string().trim().max(300),
});

export const guideDraft = draftFields.superRefine((d, ctx) => {
  function issue(field: string, message: string) {
    ctx.addIssue({code: "custom", path: [field], message});
  }
  if (!d.title) issue("title", "Give the guide a short title.");
  if (d.kind === "troubleshooting" && !d.when) issue("when", "Describe what staff will notice.");
  if (!d.steps.length || d.steps.some(s => !s)) issue("steps", "Fill in each step or remove the blank ones.");
  if (d.kind === "troubleshooting" && !d.stop) issue("stop", "Tell staff when to stop and who can help.");
});
export type GuideDraft = z.infer<typeof guideDraft>;
export type Guide = {
  id: string;
  target: GuideTarget;
  draft: GuideDraft;
  state: "pending" | "approved";
  replaces: string | null;
  author: string;
  reviewer: string | null;
  updatedAt: string;
};

export const guideHref = (target: TargetRef) => "/guides?" + target.type + "=" + target.id;
export const recordHref = (target: TargetRef) => (target.type === "asset" ? "/assets/" : "/locations/") + target.id;

export function guideMatches(target: GuideTarget, selected: TargetRef) {
  return selected.type === "asset" ? target.type === "asset" && target.id === selected.id
    : target.locationId === selected.id || target.buildingId === selected.id;
}

const ignore = new Set("a an the has have how why where what is are do does did can i we my our to of on for in at with it theres there s please help me show find".split(" "));
const aliases: Record<string, string> = {
  mic: "microphone", mics: "microphone", microphones: "microphone", tv: "television",
  screen: "display", screens: "display", audio: "sound", lights: "light", bulbs: "bulb",
  procedures: "procedure", troubleshoot: "troubleshooting",
};
function tokens(value: string) {
  return (value.toLowerCase().replace(/[’']/g, "").match(/[\p{L}\p{N}]+/gu) || [])
    .filter(word => !ignore.has(word)).map(word => Object.hasOwn(aliases, word) ? aliases[word] : word);
}
const starts = (word: string, term: string) => word === term || (term.length > 1 && word.startsWith(term));

export function targetMatches(t: GuideTarget, query: string) {
  const text = tokens(t.name + " " + t.context);
  return tokens(query).every(term => text.some(word => starts(word, term)));
}

// Match exact sources only. Never synthesize troubleshooting instructions from search terms.
export function searchGuides(guides: Guide[], query: string) {
  const terms = tokens(query);
  if (query.trim() && !terms.length) return [];
  const ranked: { guide: Guide; score: number }[] = [];
  for (const guide of guides) {
    if (guide.state !== "approved") continue;
    const { draft, target } = guide;
    const title = tokens(draft.title + " " + draft.when);
    const context = tokens(target.name + " " + target.context + " " + draft.kind);
    const body = tokens(draft.steps.join(" ") + " " + draft.success + " " + draft.stop);
    const scores = terms.map(term => title.some(word => starts(word, term)) ? 4 :
      context.some(word => starts(word, term)) ? 2 : body.some(word => starts(word, term)) ? 1 : 0);
    if (!scores.includes(0)) ranked.push({guide, score: scores.reduce<number>((a, b) => a + b, 0)});
  }
  return ranked.sort((a, b) => b.score - a.score).map(row => row.guide);
}

export function handoff(guide: Guide, position: number) {
  const { target, draft } = guide;
  const step = Number.isInteger(position) && position >= 1 && position <= draft.steps.length ? position : 0;
  return {
    title: ("Follow up on " + draft.title + " · " + target.name).slice(0, 200),
    details: [
      "Guide: " + draft.title,
      [target.name, target.context].filter(Boolean).join(" · "),
      step ? "Stopped at step " + step + " of " + draft.steps.length + ": " + draft.steps[step - 1] : "",
      draft.stop && "Escalation: " + draft.stop,
    ].filter(Boolean).join("\n"),
  };
}
