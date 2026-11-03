import Papa from "papaparse";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ParsedRecipients {
  valid: string[];
  invalid: string[];
}

// Splits raw cells into tokens, keeps those that contain "@" (so CSV headers and name columns are ignored),
// lowercases, dedupes in first-seen order, and separates valid addresses from malformed ones.
export function extractEmails(cells: string[]): ParsedRecipients {
  const valid = new Set<string>();
  const invalid = new Set<string>();
  for (const token of cells.flatMap((c) => c.split(/[\s,;]+/))) {
    const t = token.trim().replace(/^<|>$/g, "").toLowerCase();
    if (!t.includes("@")) continue;
    (EMAIL_RE.test(t) ? valid : invalid).add(t);
  }
  return { valid: [...valid], invalid: [...invalid] };
}

// Parses a CSV or TXT file in the browser with papaparse and extracts the email addresses from every cell.
export function parseRecipientFile(file: File): Promise<ParsedRecipients> {
  return new Promise((resolve, reject) => {
    Papa.parse<string[]>(file, {
      skipEmptyLines: true,
      complete: (result) => resolve(extractEmails(result.data.flat())),
      error: reject,
    });
  });
}
