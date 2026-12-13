import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { ASSET_CATEGORIES } from "./constants";
import { aiConfigured } from "./nameplate";

// Reads vendor invoices from a PDF or a photo. Needs ANTHROPIC_API_KEY;
// without it the file is still kept and the details are typed in.

const Bills = z.object({
  invoices: z
    .array(
      z.object({
        vendor: z.string().nullable().describe("The business that sent the bill, as printed on it"),
        invoiceNumber: z.string().nullable(),
        invoiceDate: z.string().nullable().describe("The invoice date as YYYY-MM-DD"),
        total: z.number().nullable().describe("The total billed, in dollars, including tax. Not the balance after payments"),
        description: z.string().nullable().describe("One short line saying what the work or goods were, e.g. \"Replaced capacitor on rooftop unit 3\""),
        trade: z.enum(ASSET_CATEGORIES as [string, ...string[]]).nullable(),
        workOrderNumber: z.number().int().nullable().describe("A customer work order or job number printed on the bill, if any"),
        lineItems: z
          .array(
            z.object({
              description: z.string().describe("The line as the vendor wrote it"),
              detail: z.string().nullable().describe("Any smaller explanatory text printed under the line"),
              quantity: z.number().nullable(),
              unitPrice: z.number().nullable().describe("Price each, in dollars"),
              amount: z.number().nullable().describe("Line total, in dollars"),
              unit: z.string().nullable().describe('The piece of equipment this line is for, as the bill names it, e.g. "Unit #9", "RTU 3", "Walk-in cooler". Null when the bill does not say'),
            }),
          )
          .describe("Every charge line on the invoice, in order, as printed. Tax, fees and discounts that have their own row in the totals are lines too when they are not zero"),
        vendorPhone: z.string().nullable(),
        vendorEmail: z.string().nullable(),
        vendorAddress: z.string().nullable().describe("The vendor's own address, not the customer's or the service address"),
        unsure: z.array(z.string()).describe("Short notes on anything hard to read or guessed, naming the field"),
      }),
    )
    .describe("One entry per separate invoice in the file, in page order. Empty when the file is not an invoice"),
});

export type BillReading = z.infer<typeof Bills>["invoices"][number];

const INSTRUCTIONS = `This file is one or more bills sent to a facilities team by vendors (contractors, service companies, suppliers). They are entering the bills into their records and will check your reading against the file.

A file may be a single invoice, a multi-page invoice, or several different invoices scanned together. Return one entry per separate invoice. Pages that continue the same invoice belong to that invoice.

Copy invoice numbers character for character. Some vendors print a job number in place of an invoice number; use it as the invoice number when no other is printed. Use the invoice date, not the due date or service date, unless only one date is printed. For the total, use the full amount billed including tax. Leave a field null when it is not on the bill or can't be read; a blank is more useful to them than a guess, and say what was unclear in "unsure".

List the line items exactly as the vendor wrote them, keeping their wording, quantities and prices, and put any explanatory text printed beneath a line in its "detail". Do not merge, split or reword lines. When a line, its detail, or the bill as a whole names the equipment worked on, give that name in the line's "unit"; a bill may cover several units, so set it line by line, and when the whole bill is plainly about one unit give that unit on each line of work on it. The lines should add up to the total; if they don't, say so in "unsure".

Write the description in plain words a building manager would recognise. Pick the trade that best fits the work, or null when none fits. If the file is not a bill at all, return no invoices.`;

export type BillResult = { ok: true; invoices: BillReading[] } | { ok: false; reason: string };

const FAILED = "This file couldn't be read automatically just now. Type the details in.";

export async function readInvoiceFile(data: Buffer, mime: string): Promise<BillResult> {
  if (!aiConfigured()) return { ok: false, reason: "Automatic reading isn't set up yet, so type the details in." };
  const client = new Anthropic({ timeout: 120_000, maxRetries: 1 });
  const base64 = data.toString("base64");
  try {
    const response = await client.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 8000,
      output_config: { effort: "low", format: zodOutputFormat(Bills) },
      messages: [
        {
          role: "user",
          content: [
            mime === "application/pdf"
              ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } }
              : { type: "image", source: { type: "base64", media_type: mime as "image/jpeg" | "image/png" | "image/webp", data: base64 } },
            { type: "text", text: INSTRUCTIONS },
          ],
        },
      ],
    });
    if (response.stop_reason === "refusal" || !response.parsed_output) return { ok: false, reason: FAILED };
    return { ok: true, invoices: response.parsed_output.invoices.slice(0, 40) };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      console.error("Invoice reading failed: the AI key was rejected");
      return { ok: false, reason: "Automatic reading is set up with a key that isn't working. Type the details in for now." };
    }
    if (e instanceof Anthropic.RateLimitError) return { ok: false, reason: "Automatic reading is busy right now. Type the details in, or remove this file and add it again in a minute." };
    if (e instanceof Anthropic.APIError) console.error("Invoice reading failed", e.status, e.message);
    else console.error("Invoice reading failed", e);
    return { ok: false, reason: FAILED };
  }
}
