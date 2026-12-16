import assert from "node:assert/strict";
import { test } from "node:test";
import { chat, nameFrom, startsNew } from "./text-intake";

test("greetings and sign-offs aren't problems", () => {
  for (const hi of ["Hi", "hello!", "Hey there", "Good morning", "test", "?", "👋"]) assert.equal(chat(hi), "hello", hi);
  for (const bye of ["Thanks!", "thank you", "ok", "Got it.", "K"]) assert.equal(chat(bye), "thanks", bye);
  for (const real of ["Toilet clogged", "AC out in nursery", "hi the sink is leaking", "leak", "ok the door is fixed but the lock sticks"]) assert.equal(chat(real), null, real);
  assert.equal(chat(""), null);
});

test("names", () => {
  assert.equal(nameFrom("Maria Lopez"), "Maria Lopez");
  assert.equal(nameFrom("maria lopez"), "Maria Lopez");
  assert.equal(nameFrom("JOHN O'BRIEN"), "John O'Brien");
  assert.equal(nameFrom("My name is Ana-Sofia De La Cruz."), "Ana-Sofia De La Cruz");
  assert.equal(nameFrom("it's Sam"), "Sam");
  assert.equal(nameFrom("The leak is by the back door near room 4"), null);
  assert.equal(nameFrom("Room 204"), null);
  assert.equal(nameFrom("thanks"), null);
  assert.equal(nameFrom(""), null);
});

test("NEW starts a different problem", () => {
  assert.equal(startsNew("NEW broken window in the lobby"), "broken window in the lobby");
  assert.equal(startsNew("new: light out"), "light out");
  assert.equal(startsNew("New"), null);
  assert.equal(startsNew("Newspaper rack fell over"), null);
});
