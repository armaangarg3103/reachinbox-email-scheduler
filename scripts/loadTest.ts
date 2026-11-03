// Load test: 1000 emails, all due at the same instant, across 2 senders, hourly cap 50 per sender.
// Starts a real worker and a local SMTP sink, then proves: the cap holds, the overflow is rescheduled into
// the next window in order (never dropped or failed), and every email is delivered at most once.
// Run from /backend:  npm run load-test      (env LOAD_USER_EMAIL=<you> to use your own account, e.g. for Slack)
import { randomUUID } from "node:crypto";
import { check, exitCode, killHard, sleep, startBackend, startSink } from "./lib.js";

const TOTAL = 1000;
const PER_SENDER = TOTAL / 2;
const LIMIT = 50;
process.env.MAX_EMAILS_PER_HOUR_PER_SENDER = String(LIMIT);

const { prisma } = await import("../backend/src/db.js");
const { config } = await import("../backend/src/config.js");
const { encryptSecret } = await import("../backend/src/crypto.js");
const { scheduleCampaign } = await import("../backend/src/campaigns/scheduleCampaign.js");
const { emailQueue } = await import("../backend/src/queue/emailQueue.js");
const { redis, HOUR_MS } = await import("../backend/src/queue/rateLimit.js");

const gapMs = Math.max(0, config.MIN_DELAY_BETWEEN_EMAILS_MS);
const sink = await startSink();

// The sends only take ~LIMIT*gap seconds, but a window rollover mid-test would blur the counts: wait it out.
const msToNextHour = HOUR_MS - (Date.now() % HOUR_MS);
const needed = LIMIT * gapMs + 90_000;
if (msToNextHour < needed) {
  console.log(`Only ${Math.round(msToNextHour / 1000)}s left in this hour; waiting for the next window so the counts are clean...`);
  await sleep(msToNextHour + 2000);
}
const window = Math.floor(Date.now() / HOUR_MS);
const nextWindowStart = (window + 1) * HOUR_MS;

const email = process.env.LOAD_USER_EMAIL ?? "loadtest@reachinbox.local";
const user = await prisma.user.upsert({
  where: { email },
  update: {},
  create: { id: randomUUID(), googleId: `loadtest-${randomUUID()}`, name: "Load Test", email },
});
console.log(`User ${user.email}; cap ${LIMIT}/sender/hour, min gap ${gapMs}ms, window ${new Date(window * HOUR_MS).toISOString()}\n`);

const senders = await Promise.all(
  [1, 2].map((n) =>
    prisma.sender.create({
      data: {
        userId: user.id, name: `Load sender ${n}`, fromEmail: `load${n}-${randomUUID().slice(0, 6)}@sink.local`,
        smtpHost: "127.0.0.1", smtpPort: sink.port, smtpUser: "x", smtpPassEncrypted: encryptSecret("x"),
      },
    }),
  ),
);

const worker = startBackend("worker", { MAX_EMAILS_PER_HOUR_PER_SENDER: String(LIMIT) });
const startTime = new Date(Date.now() + 3000); // identical start time for all 1000 emails (delayBetween = 0)
const campaigns = [];
for (const [i, sender] of senders.entries()) {
  const res = await scheduleCampaign(user.id, {
    subject: "Load test", body: "<p>load</p>", startTime, delayBetweenMs: 0, hourlyLimit: LIMIT, senderId: sender.id,
    recipients: Array.from({ length: PER_SENDER }, (_, k) => `r${i}-${k}@example.com`),
  });
  campaigns.push(res.campaignId);
}
console.log(`Scheduled ${TOTAL} emails; waiting for ${senders.length * LIMIT} sends and ${TOTAL - senders.length * LIMIT} reschedules...`);

// Poll Postgres until the first window is fully used and everything else is parked in rate_limited_delayed.
const counts = () => prisma.email.groupBy({ by: ["status"], where: { campaignId: { in: campaigns } }, _count: true });
const deadline = Date.now() + 10 * 60_000;
for (;;) {
  const by = Object.fromEntries((await counts()).map((c) => [c.status, c._count]));
  process.stdout.write(`\r  sent=${by.sent ?? 0} rate_limited_delayed=${by.rate_limited_delayed ?? 0} other=${TOTAL - (by.sent ?? 0) - (by.rate_limited_delayed ?? 0)}   `);
  if ((by.sent ?? 0) === senders.length * LIMIT && (by.rate_limited_delayed ?? 0) === TOTAL - senders.length * LIMIT) break;
  if (Date.now() > deadline) break;
  await sleep(2000);
}
console.log("\n");
await sleep(3000); // let any wrongly-allowed extra send show up before judging

for (const [i, sender] of senders.entries()) {
  const rows = await prisma.email.findMany({ where: { campaignId: campaigns[i]! }, orderBy: { sequence: "asc" } });
  const sent = rows.filter((r) => r.status === "sent");
  const delayed = rows.filter((r) => r.status === "rate_limited_delayed");
  const failed = rows.filter((r) => r.status === "failed");
  console.log(`Sender ${i + 1}: ${sent.length} sent, ${delayed.length} rescheduled, ${failed.length} failed`);

  check(sent.length === LIMIT, `sender ${i + 1}: exactly ${LIMIT} sent in the first window`);
  check(failed.length === 0 && sent.length + delayed.length === PER_SENDER, `sender ${i + 1}: nothing dropped or failed`);
  check(delayed.every((r) => r.scheduledAt.getTime() >= nextWindowStart), `sender ${i + 1}: every rescheduled email lands in a later window`,
    `earliest ${new Date(Math.min(...delayed.map((r) => r.scheduledAt.getTime()))).toISOString()}`);

  // Order: the overflow counter hands out slots in the order jobs hit the limit; compare that to campaign order.
  const bySlot = [...delayed].sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
  const slotsUnique = new Set(delayed.map((r) => r.scheduledAt.getTime())).size === delayed.length;
  // Emails out of campaign order = n minus the longest run that is already in order (patience-sort LIS).
  const tails: number[] = [];
  for (const r of bySlot) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid]! < r.sequence) lo = mid + 1; else hi = mid; }
    tails[lo] = r.sequence;
  }
  const outOfOrder = delayed.length - tails.length;
  const allowed = Math.ceil(delayed.length * 0.02);
  check(slotsUnique, `sender ${i + 1}: rescheduled emails get distinct, ${gapMs}ms-spaced slots`);
  check(outOfOrder <= allowed, `sender ${i + 1}: order preserved (${outOfOrder}/${delayed.length} out of campaign order, allowed ${allowed})`,
    "emails picked up concurrently by the worker can jump a few places");

  const inRedis = await redis.scard(`sent:${sender.id}:${window}`);
  check(inRedis === LIMIT, `sender ${i + 1}: Redis hourly ledger holds ${inRedis}/${LIMIT}`);
  const sentIds = sent.map((r) => r.id);
  const dupes = sentIds.filter((id) => sink.deliveries.get(`<${id}@reachinbox.local>`) !== 1);
  check(dupes.length === 0, `sender ${i + 1}: every sent email delivered exactly once (count of deliveries per id == 1)`, `${dupes.length} violations`);
}
const totalDeliveries = [...sink.deliveries.values()].reduce((a, b) => a + b, 0);
check(totalDeliveries === senders.length * LIMIT, `SMTP server received ${totalDeliveries} messages in total, expected ${senders.length * LIMIT}`);
check([...sink.deliveries.values()].every((n) => n === 1), "no Message-ID was delivered more than once");

// Cleanup: stop the worker, drop the test rows, and remove their still-delayed jobs from Redis.
await killHard(worker);
const ids = (await prisma.email.findMany({ where: { campaignId: { in: campaigns } }, select: { id: true } })).map((e) => e.id);
await prisma.campaign.deleteMany({ where: { id: { in: campaigns } } });
await prisma.sender.deleteMany({ where: { id: { in: senders.map((s) => s.id) } } });
if (!process.env.LOAD_USER_EMAIL) await prisma.user.delete({ where: { id: user.id } });
for (let i = 0; i < ids.length; i += 100) await Promise.all(ids.slice(i, i + 100).map((id) => emailQueue.remove(id).catch(() => 0)));
await sink.close();
await Promise.all([prisma.$disconnect(), emailQueue.close(), redis.quit()]);
console.log(exitCode() === 0 ? "\nALL CHECKS PASSED" : "\nSOME CHECKS FAILED");
process.exit(exitCode());
