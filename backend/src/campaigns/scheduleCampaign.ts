import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "../db.js";
import { HttpError } from "../http.js";
import { logger } from "../logger.js";
import { SEND_JOB, emailQueue } from "../queue/emailQueue.js";
import { syncEmails } from "../search.js";
import { normalizeRecipients } from "./recipients.js";

export const createCampaignBody = z.object({
  subject: z.string().trim().min(1).max(998),
  body: z.string().min(1).max(500_000),
  recipients: z.array(z.string()).min(1).max(20_000),
  // An explicit offset is required so "10:00" can never be read in the server's time zone by accident.
  startTime: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
  delayBetweenMs: z.number().int().min(0).max(24 * 60 * 60 * 1000),
  hourlyLimit: z.number().int().min(1).max(100_000),
  senderId: z.uuid().optional(),
});

export type CreateCampaignInput = z.infer<typeof createCampaignBody>;

// Splits a list into consecutive slices of at most `size` items.
function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// Schedules a campaign: validates and dedupes recipients, resolves the sender (given, or the user's oldest),
// writes the Campaign and all Email rows in one transaction, then adds one delayed BullMQ job per email
// (jobId = email id, delay = sendAt - now, min 0) in batches of 500.
export async function scheduleCampaign(userId: string, input: CreateCampaignInput) {
  const { valid, invalid } = normalizeRecipients(input.recipients);
  if (invalid.length > 0) {
    throw new HttpError(400, `invalid recipient emails: ${invalid.slice(0, 10).join(", ")}`);
  }

  const sender = await prisma.sender.findFirst({
    where: { userId, ...(input.senderId ? { id: input.senderId } : {}) },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!sender) {
    throw input.senderId ? new HttpError(404, "sender not found") : new HttpError(400, "create a sender first");
  }

  const startMs = input.startTime.getTime();
  const emails = valid.map((recipient, sequence) => ({
    id: randomUUID(),
    sequence,
    recipient,
    scheduledAt: new Date(startMs + sequence * input.delayBetweenMs),
  }));

  const campaign = await prisma.$transaction(
    async (tx) => {
      const created = await tx.campaign.create({
        data: {
          userId,
          senderId: sender.id,
          subject: input.subject,
          body: input.body,
          startTime: input.startTime,
          delayBetweenMs: input.delayBetweenMs,
          hourlyLimit: input.hourlyLimit,
        },
        select: { id: true },
      });
      for (const batch of chunk(emails, 1000)) {
        await tx.email.createMany({ data: batch.map((e) => ({ ...e, campaignId: created.id })) });
      }
      return created;
    },
    { timeout: 60_000 },
  );

  syncEmails(emails.map((e) => e.id));

  // Rows are committed before jobs exist. If enqueueing fails here, the emails stay 'scheduled'
  // and boot reconciliation re-adds them; re-adding is safe because jobId = email id.
  try {
    for (const batch of chunk(emails, 500)) {
      await emailQueue.addBulk(
        batch.map((e) => ({
          name: SEND_JOB,
          data: { emailId: e.id },
          opts: { jobId: e.id, delay: Math.max(0, e.scheduledAt.getTime() - Date.now()) },
        })),
      );
    }
  } catch (err) {
    logger.error({ err, campaignId: campaign.id }, "enqueue failed after commit; reconciliation will retry");
    throw err;
  }

  return {
    campaignId: campaign.id,
    emailCount: emails.length,
    firstSendAt: emails[0]!.scheduledAt,
    lastSendAt: emails[emails.length - 1]!.scheduledAt,
  };
}
