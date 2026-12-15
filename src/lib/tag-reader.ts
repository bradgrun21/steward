import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { CaptureKind } from "./capture";
import { aiConfigured } from "./nameplate";

// Reads a label from a photo: an extinguisher tag, an
// inspection sticker, a paint can, a lamp or ballast. Needs ANTHROPIC_API_KEY;
// without it the photo is still kept and the details are typed in.

const Tag = z.object({
  readable: z.boolean().describe("false when the photo doesn't show the kind of label asked for, or none of it can be read"),
  title: z.string().nullable().describe("A few plain words for what this is, only if the label itself says (e.g. 'Elevator certificate'). Null when the label doesn't say."),
  answers: z.array(z.object({ key: z.string(), value: z.string() })).describe("One entry per question that the label answers. Leave a question out when the label doesn't say."),
  lastDate: z.string().nullable().describe("YYYY-MM-DD. The most recent date the item was inspected, serviced, tested or issued, if the label shows one."),
  dueDate: z.string().nullable().describe("YYYY-MM-DD. The expiry or next-due date, only if it is printed or written on the label. Never work it out yourself."),
  unsure: z.array(z.string()).describe("Short notes, in plain words, on anything hard to read or ambiguous that a person should double-check."),
});

export type TagReading = z.infer<typeof Tag>;
export type TagResult = { ok: true; reading: TagReading } | { ok: false; reason: string };

const HOW: Record<string, string> = {
  extinguisher:
    "This is the inspection or service tag on a fire extinguisher (or the extinguisher's own label). Service tags are usually punched: a hole through a month and a year marks the last annual service. Read the punched month and year as the last inspection date, using the first day of that month. If monthly check initials are written on the back, ignore them.",
  inspection: "This is an inspection sticker, test tag, permit or certificate for building equipment (elevator, boiler, backflow preventer, fire alarm, sprinkler, kitchen hood and so on).",
  paint: "This is the label on a can of paint, stain or sealer, often with a store-printed tint sticker giving the colour name, colour code and formula.",
  lamp: "This is the print on a light bulb or tube, or the label on a ballast or LED driver.",
};

export async function readTag(kind: CaptureKind, image: Buffer, mime: "image/jpeg" | "image/png" | "image/webp", today: string): Promise<TagResult> {
  const typeIn = "Type the details in from the photo.";
  if (!aiConfigured()) return { ok: false, reason: "Automatic reading isn't set up yet." };
  const questions = kind.fields.filter((f) => !f.date).map((f) => `- ${f.key}: ${f.label}${f.options ? ` (one of: ${f.options.join(", ")})` : ""}${f.hint ? `. ${f.hint}` : ""}`).join("\n");
  const instructions = `${HOW[kind.id] ?? ""}

Read what the label says and answer these questions, using the key before each colon:
${questions}

Copy codes, numbers and names exactly as written. Do not guess: leave out anything the label doesn't show, and list anything you can't read clearly under unsure. Today is ${today}; a date on the label with a two-digit year is in this century. If the photo isn't this kind of label, set readable to false.`;
  const client = new Anthropic({ timeout: 60_000, maxRetries: 1 });
  try {
    const response = await client.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      output_config: { effort: "low", format: zodOutputFormat(Tag) },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mime, data: image.toString("base64") } },
            { type: "text", text: instructions },
          ],
        },
      ],
    });
    if (response.stop_reason === "refusal" || !response.parsed_output) return { ok: false, reason: `The label couldn't be read automatically. ${typeIn}` };
    return { ok: true, reading: response.parsed_output };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      console.error("Label reading failed: the AI key was rejected");
      return { ok: false, reason: `Automatic reading is set up with a key that isn't working. ${typeIn}` };
    }
    if (e instanceof Anthropic.RateLimitError) return { ok: false, reason: "Automatic reading is busy right now. Try again in a minute, or type the details in." };
    console.error("Label reading failed", e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
    return { ok: false, reason: `The label couldn't be read automatically just now. ${typeIn}` };
  }
}
