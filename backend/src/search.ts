import { Client } from "@elastic/elasticsearch";
import type { EmailStatus, Prisma } from "@prisma/client";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { logger } from "./logger.js";

export const EMAIL_INDEX = config.ELASTIC_INDEX;
export const es = new Client({ node: config.ELASTIC_URL });

// Creates the emails index with its mapping if it does not exist yet (safe to call repeatedly).
export async function ensureIndex(): Promise<void> {
  if (await es.indices.exists({ index: EMAIL_INDEX })) return;
  await es.indices.create({
    index: EMAIL_INDEX,
    mappings: {
      properties: {
        recipient: { type: "keyword", fields: { text: { type: "text" } } },
        subject: { type: "text" },
        body: { type: "text" },
        status: { type: "keyword" },
        scheduledAt: { type: "date" },
        sentAt: { type: "date" },
        userId: { type: "keyword" },
        campaignId: { type: "keyword" },
      },
    },
  });
}

// Prisma include that loads everything an ES document needs.
export const docInclude = { campaign: { select: { userId: true, subject: true, body: true } } } as const;
type DocRow = Prisma.EmailGetPayload<{ include: typeof docInclude }>;

// Bulk-upserts rows into ES (doc id = email id). Returns true if ES reported per-document errors.
export async function bulkIndex(rows: DocRow[]): Promise<boolean> {
  const res = await es.bulk({
    operations: rows.flatMap((e) => [
      { index: { _index: EMAIL_INDEX, _id: e.id } },
      {
        recipient: e.recipient,
        subject: e.campaign.subject,
        body: e.campaign.body,
        status: e.status,
        scheduledAt: e.scheduledAt,
        sentAt: e.sentAt,
        userId: e.campaign.userId,
        campaignId: e.campaignId,
      },
    ]),
  });
  return res.errors;
}

// Loads the emails from Postgres (the source of truth) and indexes their current state, 1000 at a time.
async function indexFromDb(ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await prisma.email.findMany({ where: { id: { in: ids.slice(i, i + 1000) } }, include: docInclude });
    if (rows.length > 0 && (await bulkIndex(rows))) logger.error({ count: rows.length }, "some emails failed to index");
  }
}

// Fire-and-forget re-index after a create or status change. Never throws: search lag must not break sending.
export function syncEmails(ids: string[]): void {
  indexFromDb(ids).catch((err: unknown) => logger.error({ err, count: ids.length }, "elasticsearch indexing failed"));
}

// Full-text search over the caller's emails (recipient, subject, body), optionally filtered by status.
export async function searchEmails(userId: string, q: string, status: EmailStatus | undefined, size: number) {
  const res = await es.search<Record<string, unknown>>({
    index: EMAIL_INDEX,
    size,
    query: {
      bool: {
        filter: [{ term: { userId } }, ...(status ? [{ term: { status } }] : [])],
        ...(q ? { must: [{ multi_match: { query: q, fields: ["recipient.text", "recipient", "subject^2", "body"] } }] } : {}),
      },
    },
    sort: q ? ["_score"] : [{ scheduledAt: "desc" }],
  });
  return {
    total: typeof res.hits.total === "number" ? res.hits.total : (res.hits.total?.value ?? 0),
    items: res.hits.hits.map((h) => ({ id: h._id, ...h._source })),
  };
}
