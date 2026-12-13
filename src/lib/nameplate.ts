import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { ASSET_CATEGORIES } from "./constants";

// Reads the data plate on a piece of equipment from a photo. Needs
// ANTHROPIC_API_KEY; without it the scan page still keeps the photo and the
// details are typed in by hand.

export function aiConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

const Plate = z.object({
  readable: z.boolean().describe("false when the photo shows no equipment data plate or none of it can be read"),
  equipment: z.string().nullable().describe('What it is, in a few plain words, e.g. "Rooftop packaged AC unit", "Gas water heater"'),
  category: z.enum(ASSET_CATEGORIES as [string, ...string[]]).nullable(),
  manufacturer: z.string().nullable(),
  model: z.string().nullable().describe("Model number exactly as printed"),
  serialNumber: z.string().nullable().describe("Serial number exactly as printed"),
  manufactureYear: z.number().int().nullable().describe("Four-digit year the unit was built"),
  yearSource: z
    .enum(["printed", "serial"])
    .nullable()
    .describe('"printed" when a manufacture date is on the plate, "serial" when worked out from the serial number format'),
  specs: z
    .array(z.object({ label: z.string(), value: z.string() }))
    .describe("Other useful facts on the plate: capacity or tonnage, refrigerant and charge, voltage and phase, amps, gas input, filter size"),
  unsure: z.array(z.string()).describe("Short notes on anything hard to read or guessed, naming the field"),
});

export type PlateReading = z.infer<typeof Plate>;

const INSTRUCTIONS = `This photo should show the manufacturer's data plate (nameplate) on a piece of building equipment. A facilities team is adding the equipment to their records and will check your reading against the photo.

Copy the model and serial numbers character for character. These plates are often faded, scratched or shot at an angle, and characters like 0/O, 1/I, 5/S and 8/B get confused, so when a character is uncertain, give your best reading and say so in "unsure". Leave a field null when it is not on the plate or can't be read; a blank is more useful to them than a guess.

For the year built, use a printed manufacture date when there is one. Otherwise work it out from the serial number only if you know that manufacturer's serial format well, and set yearSource to "serial". If the format could mean more than one year, leave the year null and mention it in "unsure".

Pick the category that best fits the equipment. If the photo is not an equipment data plate, set readable to false and leave the rest empty.`;

export type PlateResult = { ok: true; reading: PlateReading } | { ok: false; reason: string };

export async function readNameplate(image: Buffer, mime: "image/jpeg" | "image/png" | "image/webp"): Promise<PlateResult> {
  if (!aiConfigured()) return { ok: false, reason: "Automatic reading isn't set up yet." };
  const client = new Anthropic({ timeout: 60_000, maxRetries: 1 });
  try {
    const response = await client.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      output_config: { effort: "low", format: zodOutputFormat(Plate) },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mime, data: image.toString("base64") } },
            { type: "text", text: INSTRUCTIONS },
          ],
        },
      ],
    });
    if (response.stop_reason === "refusal" || !response.parsed_output)
      return { ok: false, reason: "The plate couldn't be read automatically. Type the details in from the photo." };
    return { ok: true, reading: response.parsed_output };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      console.error("Nameplate reading failed: the AI key was rejected");
      return { ok: false, reason: "Automatic reading is set up with a key that isn't working. Type the details in for now." };
    }
    if (e instanceof Anthropic.RateLimitError) return { ok: false, reason: "Automatic reading is busy right now. Try again in a minute, or type the details in." };
    if (e instanceof Anthropic.APIError) {
      console.error("Nameplate reading failed", e.status, e.message);
      return { ok: false, reason: "The plate couldn't be read automatically just now. Type the details in from the photo." };
    }
    console.error("Nameplate reading failed", e);
    return { ok: false, reason: "The plate couldn't be read automatically just now. Type the details in from the photo." };
  }
}

/** The plate's extra facts as lines for the asset's notes. */
export function plateNotes(r: PlateReading): string {
  return [
    ...r.specs.filter((s) => s.label && s.value).map((s) => `${s.label}: ${s.value}`),
    r.manufactureYear ? `Built ${r.manufactureYear}${r.yearSource === "serial" ? " (worked out from the serial number)" : ""}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}
