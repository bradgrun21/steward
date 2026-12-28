import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { refine } from "./ops-advice";
import type { Coordinator } from "./ops-data";
import type { Job } from "./owner-operations";

// Only these alternatives go to the model. Everything outside the matching
// phrases (including the reference, amounts, dates and approval limits) stays local.
// Each pair keeps the same request. The model cannot add, omit or reorder a question.
const wording: [string, string, string][] = [
  ["Thanks for the update.", "Thanks for keeping us posted.", "Thank you for the update."],
  ["Please let us know when you're on site.", "Please check in when you're on site.", "Let us know once you're on site."],
  ["Please let me know when you're on site.", "Please check in with me when you're on site.", "Let me know once you're on site."],
  ["Were you able to get on site?", "Did you make it on site?", "Could you let us know if you got on site?"],
  ["Thanks for checking in.", "Thanks for letting us know you're there.", "Thank you for checking in."],
  ["Thanks for letting me know.", "Thanks for the heads-up.", "Thank you for letting me know."],
  ["When do you expect to arrive?", "What's your updated ETA?", "What time do you expect to arrive?"],
  ["Thanks! I'll check", "Thank you. I'll check", "Thanks, I'll check"],
  ["Thanks! Does", "Thank you. Does", "Thanks for the details. Does"],
  ["Which day did you have in mind for", "What date works for", "What day did you have in mind for"],
  ["Did you mean AM or PM?", "Is that AM or PM?", "Could you clarify AM or PM?"],
  ["What day and arrival window work for you?", "Which day and arrival window suit you?", "What day and time window could you come by?"],
  ["What arrival window works on", "What time window works for you on", "What arrival window suits you on"],
  ["That time has passed.", "That time has already passed.", "We're past that time now."],
  ["Thanks for the estimate.", "Thanks for sending the estimate.", "Thank you for the estimate."],
  ["Could you break down parts and labor and confirm whether", "Could you itemize parts and labor and tell us whether", "Could you break down parts and labor and tell us if"],
  ["We'll review the charges and get back to you.", "We'll check the charges and follow up.", "We'll get back to you after reviewing the charges."],
  ["Thank you! Please send", "Thanks. Please send us", "Thanks for the update. Please share"],
  ["Could you clarify what's been done and what's still needed?", "What's been done so far, and what remains?", "Could you tell us what's done and what still needs attention?"],
  ["Could you check whether a return visit is covered?", "Can you check if a return visit is covered?", "Could you let us know whether a return visit is covered?"],
  ["The technician expects to arrive at", "The technician's estimated arrival is", "The technician estimates arrival at"],
  ["Please let us know if access will be an issue.", "Please tell us if access might be a problem.", "Let us know if there may be trouble getting in."],
  ["Did they arrive?", "Have they arrived?", "Did they make it to the site?"],
  ["Have you seen them yet?", "Have you seen the contractor yet?", "Have you seen them on site yet?"],
  ["Please let us know if there are any access issues.", "Let us know if there's any trouble with access.", "Please flag any problems getting in."],
  ["How late can you let them in?", "What's the latest you can let them in?", "Until what time can you let them in?"],
  ["Would that work for you?", "Does that work for you?", "Would that time work for you?"],
  ["What time could the contractor get in?", "When could you let the contractor in?", "When could the contractor get access?"],
  ["Did the contractor make it out?", "Did the contractor visit?", "Did the contractor make it to the site?"],
  ["How is this affecting operations now?", "How is this affecting operations right now?", "What impact is this having on operations?"],
  ["Is the issue still affecting operations?", "Is this still affecting operations?", "Are operations still affected?"],
  ["The technician reports the repair is complete.", "The technician says the repair is complete.", "The technician reports finishing the repair."],
  ["Thanks for checking.", "Thanks for checking on this.", "Thank you for checking."],
  ["What's the current status?", "How are things now?", "Could you give us a status update?"],
];

const selection = z.object({ choices: z.array(z.enum(["a", "b"])) }).strict();
const unavailable = { error: "AI could not tailor this message. The standard draft is available." };

export async function inboxWording(
  job: Job,
  role: Coordinator,
): Promise<{ message?: string; error?: string }> {
  if (role !== "vendor" && role !== "facilities") return { error: "Choose a recipient first." };
  const message = job.advice[role].message;
  if (!message || job.conversation.verified || (job.hold && role === "vendor"))
    return { error: "No reply is needed." };
  if (!job.conversation.hasContext) {
    const result = await refine(job.input, role);
    return result.error ? { error: result.error } : { message: result.advice[role].message };
  }
  if (!process.env.ANTHROPIC_API_KEY?.trim())
    return { error: "AI is not configured. The standard draft is available." };

  // Work from the server's current suggestion, never the raw reply or a saved edit.
  const slots = wording
    .map(([phrase, a, b]) => ({ at: message.indexOf(phrase), phrase, a, b }))
    .filter((slot) => slot.at >= 0)
    .sort((x, y) => x.at - y.at);
  if (!slots.length) return unavailable;
  try {
    const client = new Anthropic({ timeout: 3500, maxRetries: 0 });
    const result = await client.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 128,
      system:
        "Compose a brief, natural facilities text. Choose a or b for each wording pair in order. Keep the tone consistent, clear and professional. Factual details and instructions are added separately. Return just the choices.",
      output_config: { effort: "low", format: zodOutputFormat(selection) },
      messages: [{
        role: "user",
        content: JSON.stringify({ role, pairs: slots.map(({ a, b }) => ({ a, b })) }),
      }],
    });
    const choices = result.parsed_output?.choices;
    if (result.stop_reason !== "end_turn" || choices?.length !== slots.length) return unavailable;
    let body = "";
    let offset = 0;
    for (const [i, slot] of slots.entries()) {
      const choice = choices[i];
      if (slot.at < offset || (choice !== "a" && choice !== "b")) return unavailable;
      body += message.slice(offset, slot.at) + slot[choice];
      offset = slot.at + slot.phrase.length;
    }
    return { message: body + message.slice(offset) };
  } catch {
    return unavailable;
  }
}
