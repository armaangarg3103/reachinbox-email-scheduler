import { expect, test } from "vitest";
import { normalizeRecipients } from "./recipients.js";

test("trims, lowercases and dedupes while keeping first-occurrence order", () => {
  const { valid, invalid } = normalizeRecipients([" B@x.com", "a@x.com", "b@X.com", "a@x.com "]);
  expect(valid).toEqual(["b@x.com", "a@x.com"]);
  expect(invalid).toEqual([]);
});

test("reports invalid addresses instead of dropping them", () => {
  const { valid, invalid } = normalizeRecipients(["ok@x.com", "not-an-email", ""]);
  expect(valid).toEqual(["ok@x.com"]);
  expect(invalid).toEqual(["not-an-email", ""]);
});
