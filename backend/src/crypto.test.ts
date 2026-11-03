import { expect, test } from "vitest";
import { decryptSecret, encryptSecret } from "./crypto.js";

test("round-trips and uses a fresh IV each time", () => {
  const a = encryptSecret("s3cret");
  expect(a).not.toBe(encryptSecret("s3cret"));
  expect(decryptSecret(a)).toBe("s3cret");
});

test("rejects tampered ciphertext", () => {
  const [iv, tag, data] = encryptSecret("s3cret").split(".");
  const flipped = Buffer.from(data!, "base64url");
  flipped[0] = flipped[0]! ^ 1;
  expect(() => decryptSecret([iv, tag, flipped.toString("base64url")].join("."))).toThrow();
});
