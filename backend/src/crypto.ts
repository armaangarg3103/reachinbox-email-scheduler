import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { config } from "./config.js";

const key = Buffer.from(config.SENDER_SECRET_KEY, "hex");

// Encrypts a secret with AES-256-GCM under SENDER_SECRET_KEY; returns "iv.tag.ciphertext" (base64url) for a text column.
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

// Reverses encryptSecret; the GCM auth tag makes it throw if the value was tampered with or the key is wrong.
export function decryptSecret(token: string): string {
  const [iv, tag, data] = token.split(".").map((part) => Buffer.from(part, "base64url"));
  if (!iv || !tag || !data) throw new Error("malformed encrypted secret");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
