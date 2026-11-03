import { randomUUID } from "node:crypto";
import { Worker } from "bullmq";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { encryptSecret } from "../crypto.js";
import { prisma } from "../db.js";
import { createRedis } from "../redis.js";
import { EMAIL_QUEUE, SEND_JOB, emailQueue, type EmailJobData } from "./emailQueue.js";
import { processEmail } from "./processEmail.js";
import { HOUR_MS, hourlyGate, redis, reserveSlot } from "./rateLimit.js";
import { reconcile } from "./reconcile.js";

const sendMail = vi.fn(async () => ({ messageId: "<m@x>" }));
vi.mock("nodemailer", () => ({ createTransport: () => ({ sendMail }), getTestMessageUrl: () => false }));

const USER = "44444444-4444-4444-8444-444444444444";
let senderId = "";
let worker: Worker<EmailJobData> | undefined;

// Inserts a campaign with emails due now (no jobs yet) and returns the email ids in sequence order.
async function seedCampaign(count: number, hourlyLimit = 100): Promise<string[]> {
  const ids = Array.from({ length: count }, () => randomUUID());
  await prisma.campaign.create({
    data: {
      userId: USER, senderId, subject: "s", body: "b", startTime: new Date(), delayBetweenMs: 0, hourlyLimit,
      emails: { create: ids.map((id, sequence) => ({ id, sequence, recipient: `r${sequence}@x.com`, scheduledAt: new Date() })) },
    },
  });
  return ids;
}

// Starts a real BullMQ worker running the production processor.
function startWorker(): void {
  worker = new Worker<EmailJobData>(EMAIL_QUEUE, processEmail, {
    connection: createRedis({ maxRetriesPerRequest: null }),
    concurrency: 5,
  });
}

// Polls `check` until it returns true or the timeout passes.
async function waitFor(check: () => Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
}

beforeAll(async () => {
  await prisma.user.deleteMany();
  await prisma.user.create({ data: { id: USER, googleId: "g", name: "u", email: "u@x.com" } });
  senderId = (
    await prisma.sender.create({ data: { userId: USER, name: "S", fromEmail: "s@x.com", smtpUser: "u", smtpPassEncrypted: encryptSecret("p") } })
  ).id;
});

beforeEach(async () => {
  await worker?.close();
  worker = undefined;
  await prisma.campaign.deleteMany();
  await redis.flushdb();
  sendMail.mockClear();
});

afterAll(async () => {
  await worker?.close();
  await prisma.user.deleteMany();
  await emailQueue.close();
  await redis.quit();
  await prisma.$disconnect();
});

test("duplicate jobs for the same email send it exactly once", async () => {
  const [id] = await seedCampaign(1);
  await emailQueue.add(SEND_JOB, { emailId: id! }, { jobId: id! });
  await emailQueue.add(SEND_JOB, { emailId: id! }, { jobId: id! }); // same jobId: ignored by BullMQ
  await emailQueue.add(SEND_JOB, { emailId: id! }, { jobId: `dup-${id}` }); // a different job, same email
  startWorker();

  await waitFor(async () => (await emailQueue.getJobState(`dup-${id}`)) === "completed");
  await waitFor(async () => (await emailQueue.getJobState(id!)) === "completed");
  expect(sendMail).toHaveBeenCalledTimes(1);
  expect((await prisma.email.findUniqueOrThrow({ where: { id: id! } })).status).toBe("sent");
});

test("hitting the hourly limit reschedules into the next window instead of failing", async () => {
  const ids = await seedCampaign(3, 1);
  await emailQueue.addBulk(ids.map((id) => ({ name: SEND_JOB, data: { emailId: id }, opts: { jobId: id } })));
  startWorker();

  await waitFor(async () => (await prisma.email.count({ where: { status: { in: ["sent", "rate_limited_delayed"] } } })) === 3);
  expect(sendMail).toHaveBeenCalledTimes(1);
  expect(await emailQueue.getFailedCount()).toBe(0);

  const nextWindow = (Math.floor(Date.now() / HOUR_MS) + 1) * HOUR_MS;
  const delayed = await prisma.email.findMany({ where: { status: "rate_limited_delayed" }, orderBy: { scheduledAt: "asc" } });
  // queued back to back from the window start, one gap (MIN_DELAY_BETWEEN_EMAILS_MS = 2000) apart
  expect(delayed.map((e) => e.scheduledAt.getTime())).toEqual([nextWindow, nextWindow + 2000]);
  for (const e of delayed) {
    const job = await emailQueue.getJob(e.id);
    expect(await job?.getState()).toBe("delayed");
    // moveToDelayed stores delay relative to the move, not job.timestamp, so allow drift
    expect(Math.abs(job!.timestamp + job!.delay - e.scheduledAt.getTime())).toBeLessThan(5000);
  }
});

test("the hourly gate Lua script is atomic under parallel calls", async () => {
  const results = await Promise.all(Array.from({ length: 50 }, (_, i) => hourlyGate("s1", 1, `e${i}`, 10)));
  expect(results.filter((r) => r.allowed)).toHaveLength(10);
  expect(results.filter((r) => !r.allowed).map((r) => r.n).sort((a, b) => a - b)).toEqual(
    Array.from({ length: 40 }, (_, i) => i + 1),
  );
  // a retry of an already-counted email passes without taking another slot
  expect(await hourlyGate("s1", 1, "e0", 10)).toEqual({ allowed: true, n: 0 });
});

test("parallel slot reservations never overlap", async () => {
  const now = Date.now();
  const slots = await Promise.all(Array.from({ length: 20 }, () => reserveSlot("s1", now, 2000)));
  expect(slots.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => now + i * 2000));
});

test("reconciliation re-creates missing jobs and fails interrupted sends", async () => {
  const [a, b] = await seedCampaign(2);
  await prisma.email.update({ where: { id: b! }, data: { status: "processing" } });
  await reconcile();
  expect(await emailQueue.getJobState(a!)).toBe("waiting");
  expect(await prisma.email.findUniqueOrThrow({ where: { id: b! } })).toMatchObject({ status: "failed" });
  await reconcile(); // second run is a no-op
  expect(await emailQueue.count()).toBe(1);
});
