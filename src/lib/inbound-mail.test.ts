import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { newToken, plainAddress, tokenFrom, validSignature, worthKeeping } from "./inbound-mail";

test("the organisation token is read from any of the addresses", () => {
  assert.equal(tokenFrom(["someone@example.com", "Bills <bills-abcdefghjkmn@in.example.com>"]), "abcdefghjkmn");
  assert.equal(tokenFrom(["BILLS-ABCDEFGHJKMN@in.example.com"]), "abcdefghjkmn");
  assert.equal(tokenFrom(["bills@in.example.com", "notbills-abcdefghjkmn@in.example.com"]), null);
  assert.equal(tokenFrom([]), null);
  assert.match(newToken(), /^[a-z0-9]{12}$/);
  assert.equal(tokenFrom([`bills-${newToken()}@x.test`])?.length, 12);
});

test("the sender's plain address", () => {
  assert.equal(plainAddress("Valley Air <Billing@ValleyAir.example>"), "billing@valleyair.example");
  assert.equal(plainAddress("a@b.example"), "a@b.example");
});

test("only deliveries signed with our secret, and recent, are accepted", () => {
  const key = crypto.randomBytes(24);
  const secret = "whsec_" + key.toString("base64");
  const now = 1_800_000_000_000;
  const timestamp = String(now / 1000);
  const body = '{"type":"email.received"}';
  const sig = "v1," + crypto.createHmac("sha256", key).update(`msg_1.${timestamp}.${body}`).digest("base64");
  assert.equal(validSignature(secret, { id: "msg_1", timestamp, signature: sig }, body, now), true);
  assert.equal(validSignature(secret, { id: "msg_1", timestamp, signature: `v1,AAAA ${sig}` }, body, now), true);
  assert.equal(validSignature(secret, { id: "msg_1", timestamp, signature: sig }, body + " ", now), false);
  assert.equal(validSignature(secret, { id: "msg_2", timestamp, signature: sig }, body, now), false);
  assert.equal(validSignature(secret, { id: "msg_1", timestamp, signature: sig }, body, now + 6 * 60 * 1000), false);
  assert.equal(validSignature("whsec_" + crypto.randomBytes(24).toString("base64"), { id: "msg_1", timestamp, signature: sig }, body, now), false);
  assert.equal(validSignature(secret, { id: null, timestamp, signature: sig }, body, now), false);
  assert.equal(validSignature("", { id: "msg_1", timestamp, signature: sig }, body, now), false);
});

test("PDFs are kept; logos in a signature are not", () => {
  assert.equal(worthKeeping({ content_type: "application/pdf", size: 4000 }), true);
  assert.equal(worthKeeping({ content_type: "application/octet-stream", filename: "Invoice.PDF", size: 4000 }), true);
  assert.equal(worthKeeping({ content_type: "image/png", size: 8000, content_disposition: "inline" }), false);
  assert.equal(worthKeeping({ content_type: "image/jpeg", size: 400_000, content_disposition: "attachment" }), true);
  assert.equal(worthKeeping({ content_type: "image/png", size: 60_000, content_disposition: "inline" }), false);
  assert.equal(worthKeeping({ content_type: "application/zip", size: 4000 }), false);
  assert.equal(worthKeeping({ content_type: "application/pdf", size: 40 * 1024 * 1024 }), false);
});
