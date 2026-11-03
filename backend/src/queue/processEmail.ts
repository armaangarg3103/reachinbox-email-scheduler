import { randomUUID } from "node:crypto";
import { DelayedError, type Job } from "bullmq";
import { createTransport, getTestMessageUrl } from "nodemailer";
import { config } from "../config.js";
import { decryptSecret } from "../crypto.js";
import { prisma } from "../db.js";
import { logger } from "../logger.js";
import { syncEmails } from "../search.js";
import { notifyRateLimitHit } from "../slack.js";
import type { EmailJobData } from "./emailQueue.js";
import { HOUR_MS, acquireLock, hourlyGate, releaseLock, reserveSlot } from "./rateLimit.js";

export const INTERRUPTED = "interrupted during send, delivery unknown";

// Parks the job in the delayed set until `at` without counting an attempt (BullMQ manual delay).
async function delayUntil(job: Job<EmailJobData>, at: number, token: string | undefined): Promise<never> {
  await job.moveToDelayed(at, token);
  throw new DelayedError();
}

// BullMQ processor for one email. Steps: skip finished emails; take the per-email Redis lock;
// hourly-limit gate (full hour -> reschedule into the next window, order kept by an overflow counter);
// reserve the sender's min-gap slot (future slot -> delay to it); mark processing; SMTP send; mark sent.
export async function processEmail(job: Job<EmailJobData>, token?: string): Promise<void> {
  const email = await prisma.email.findUnique({
    where: { id: job.data.emailId },
    include: { campaign: { include: { sender: true } } },
  });
  if (!email || email.status === "sent" || email.status === "failed") return;

  const owner = token ?? randomUUID();
  // Another worker is on this email right now; look again shortly instead of dropping the job.
  if (!(await acquireLock(email.id, owner))) await delayUntil(job, Date.now() + 5000, token);

  try {
    // Only a crash mid-SMTP leaves 'processing' without a live lock: delivery unknown, so never resend.
    if (email.status === "processing") {
      await prisma.email.update({ where: { id: email.id }, data: { status: "failed", error: INTERRUPTED } });
      return;
    }

    const { campaign } = email;
    const { sender } = campaign;
    const limit = Math.min(campaign.hourlyLimit, config.MAX_EMAILS_PER_HOUR_PER_SENDER);
    const gap = Math.max(campaign.delayBetweenMs, config.MIN_DELAY_BETWEEN_EMAILS_MS);
    const now = Date.now();
    const hour = Math.floor(now / HOUR_MS);

    // A job that waited for its slot into a new hour is counted again there: conservative, never over the limit.
    const gate = await hourlyGate(sender.id, hour, email.id, limit);
    if (!gate.allowed) {
      const nextWindow = (hour + 1) * HOUR_MS;
      const at = nextWindow + (gate.n - 1) * gap;
      await prisma.email.update({
        where: { id: email.id },
        data: { status: "rate_limited_delayed", scheduledAt: new Date(at) },
      });
      // deduped per sender+hour inside, never throws; not awaited so Slack latency can't hold the lock
      void prisma.email
        .count({ where: { status: "rate_limited_delayed", campaign: { senderId: sender.id } } })
        .then((delayedCount) =>
          notifyRateLimitHit({ userId: campaign.userId, senderId: sender.id, senderEmail: sender.fromEmail, windowEnd: new Date(nextWindow), delayedCount }),
        )
        .catch(() => undefined);
      await job.updateData({ emailId: email.id });
      await delayUntil(job, at, token);
    }

    // slotAt is set once the job owns a reserved slot, so the re-run at that slot doesn't reserve another.
    if (job.data.slotAt === undefined) {
      const slot = await reserveSlot(sender.id, now, gap);
      if (slot > now) {
        await job.updateData({ emailId: email.id, slotAt: slot });
        await delayUntil(job, slot, token);
      }
    }

    // processing is set only right before SMTP (see README: at-most-once).
    const claimed = await prisma.email.updateMany({
      where: { id: email.id, status: { in: ["scheduled", "rate_limited_delayed"] } },
      data: { status: "processing", attempts: { increment: 1 } },
    });
    if (claimed.count === 0) return;

    const transport = createTransport({
      host: sender.smtpHost,
      port: sender.smtpPort,
      secure: sender.smtpPort === 465,
      auth: { user: sender.smtpUser, pass: decryptSecret(sender.smtpPassEncrypted) },
      // Kept well under the 60 s lock TTL so a live send always ends before its lock can expire.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });

    try {
      const info = await transport.sendMail({
        from: `"${sender.name}" <${sender.fromEmail}>`,
        to: email.recipient,
        subject: campaign.subject,
        html: campaign.body,
        messageId: `<${email.id}@reachinbox.local>`,
      });
      await prisma.email.update({
        where: { id: email.id },
        data: { status: "sent", sentAt: new Date(), messageId: info.messageId, error: null },
      });
      logger.info({ emailId: email.id, preview: getTestMessageUrl(info) || undefined }, "email sent");
    } catch (err) {
      const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      await prisma.email.update({
        where: { id: email.id },
        data: { status: final ? "failed" : "scheduled", error: (err as Error).message },
      });
      await job.updateData({ emailId: email.id }); // the retry reserves a fresh slot
      throw err; // BullMQ retries with exponential backoff
    }
  } finally {
    await releaseLock(email.id, owner);
    syncEmails([email.id]); // every status change in this run lands in search; never throws
  }
}
