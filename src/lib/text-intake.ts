// Reading a text someone sends to report a problem: is it only a greeting,
// is it their name, is it the start of a different problem. Pure, so it can
// be tested without a database.

const HELLO = new Set(["hi", "hello", "hey", "heythere", "hithere", "hola", "yo", "sup", "goodmorning", "goodafternoon", "goodevening", "morning", "test", "testing", "anyonethere", "areyouthere"]);
const THANKS = new Set(["thanks", "thankyou", "thankyousomuch", "thanksalot", "thx", "ty", "ok", "okay", "k", "kk", "great", "perfect", "gotit", "cool", "awesome", "sounds good", "soundsgood", "no", "nope", "nothanks", "thatsall", "thatsit", "done", "bye", "willdo"]);

export type Chat = "hello" | "thanks" | null;

/** A greeting or a sign-off rather than a problem to fix. Anything with real words in it is a problem. */
export function chat(body: string): Chat {
  const word = body.toLowerCase().replace(/[^a-z]/g, "");
  if (!word) return body.trim() ? "hello" : null; // "?" or an emoji on its own
  if (HELLO.has(word)) return "hello";
  if (THANKS.has(word)) return "thanks";
  return null;
}

/**
 * The name in a reply to "what is your first and last name?", or null when the
 * reply doesn't read as a name. Accepts "Maria Lopez", "it's Maria Lopez",
 * "my name is Maria Lopez".
 */
export function nameFrom(body: string): string | null {
  let text = body.trim().replace(/\s+/g, " ").replace(/[.!]+$/, "");
  text = text.replace(/^(hi,?\s+)?(my name is|my name's|this is|it's|its|it is|i am|i'm|im|name:?)\s+/i, "");
  if (text.length < 2 || text.length > 60) return null;
  if (!/^\p{L}[\p{L}'’.-]*( \p{L}[\p{L}'’.-]*){0,3}$/u.test(text)) return null;
  if (chat(text)) return null;
  // typed in all lower or all upper case: tidy it
  if (text === text.toLowerCase() || text === text.toUpperCase()) text = text.toLowerCase().replace(/(^|[ '’-])\p{L}/gu, (c) => c.toUpperCase());
  return text;
}

/** "NEW broken window" starts a different problem instead of adding to the last one. Returns the rest, or null. */
export function startsNew(body: string): string | null {
  const m = body.trim().match(/^new[\s:,.-]+(\S[\s\S]*)$/i);
  return m ? m[1].trim() : null;
}
