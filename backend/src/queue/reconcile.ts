import { prisma } from "../db.js";
import { logger } from "../logger.js";
import { syncEmails } from "../search.js";
import { SEND_JOB, emailQueue } from "./emailQueue.js";
import { INTERRUPTED } from "./processEmail.js";
import { isLocked } from "./rateLimit.js";

const PAGE = 500;

// Runs once at API boot. Marks crash-interrupted sends failed (no live lock = no worker mid-send), then
// re-adds a job for every pending email. addBulk with jobId = email id is a no-op for jobs that still exist,
// so only missing jobs are re-created at their stored slot; overdue ones run now and the worker re-spaces them.
export async function reconcile(): Promise<void> {
  const stuck = await prisma.email.findMany({ where: { status: "processing" }, select: { id: true } });
  let interrupted = 0;
  for (const { id } of stuck) {
    if (await isLocked(id)) continue;
    await prisma.email.update({ where: { id }, data: { status: "failed", error: INTERRUPTED } });
    syncEmails([id]);
    interrupted++;
  }

  let checked = 0;
  let cursor: string | undefined;
  for (;;) {
    const page = await prisma.email.findMany({
      where: { status: { in: ["scheduled", "rate_limited_delayed"] } },
      orderBy: { id: "asc" },
      take: PAGE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, scheduledAt: true },
    });
    if (page.length === 0) break;
    await emailQueue.addBulk(
      page.map((e) => ({
        name: SEND_JOB,
        data: { emailId: e.id },
        opts: { jobId: e.id, delay: Math.max(0, e.scheduledAt.getTime() - Date.now()) },
      })),
    );
    checked += page.length;
    cursor = page[page.length - 1]!.id;
  }
  logger.info({ interrupted, checked }, "reconciliation done");
}
