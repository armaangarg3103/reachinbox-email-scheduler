import { z } from "zod";

const emailSchema = z.email();

// Trims and lowercases each recipient, drops duplicates (first occurrence keeps its position),
// and returns invalid addresses separately so the caller can reject the request instead of silently dropping them.
export function normalizeRecipients(raw: string[]): { valid: string[]; invalid: string[] } {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const entry of raw) {
    const email = entry.trim().toLowerCase();
    if (!emailSchema.safeParse(email).success) invalid.push(entry);
    else if (!seen.has(email)) {
      seen.add(email);
      valid.push(email);
    }
  }
  return { valid, invalid };
}
