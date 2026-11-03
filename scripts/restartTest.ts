// Restart test: schedule 10 emails ~2.5 minutes ahead, hard-kill the API and the worker (SIGKILL, no graceful
// shutdown), start them again, and prove every email still goes out on time and exactly once.
// Run from /backend:  npm run restart-test      (manual version: scripts/restartTest.md)
import { randomUUID } from "node:crypto";
import { check, exitCode, killHard, sleep, startBackend, startSink } from "./lib.js";

const COUNT = 10;
const LEAD_MS = 150_000; // first email is due this long after scheduling
const GAP_MS = 5_000; // delay between emails
const DOWNTIME_MS = 30_000;
const ON_TIME_MS = 10_000; // allowed lateness vs. the reserved send time

const { prisma } = await import("../backend/src/db.js");
const { encryptSecret } = await import("../backend/src/crypto.js");
const { scheduleCampaign } = await import("../backend/src/campaigns/scheduleCampaign.js");
const { emailQueue } = await import("../backend/src/queue/emailQueue.js");
const { redis } = await import("../backend/src/queue/rateLimit.js");

const sink = await startSink();
const user = await prisma.user.create({
  data: { id: randomUUID(), googleId: `restart-${randomUUID()}`, name: "Restart Test", email: `restart-${randomUUID().slice(0, 6)}@reachinbox.local` },
});
const sender = await prisma.sender.create({
  data: {
    userId: user.id, name: "Restart sender", fromEmail: "restart@sink.local",
    smtpHost: "127.0.0.1", smtpPort: sink.port, smtpUser: "x", smtpPassEncrypted: encryptSecret("x"),
  },
});

const apiEnv = { PORT: "4100" };
let api = startBackend("server", apiEnv);
let worker = startBackend("worker");
await sleep(8000); // let both boot (the API runs reconciliation on start)

const startTime = new Date(Date.now() + LEAD_MS);
const { campaignId } = await scheduleCampaign(user.id, {
  subject: "Restart test", body: "<p>hi</p>", startTime, delayBetweenMs: GAP_MS, hourlyLimit: 1000, senderId: sender.id,
  recipients: Array.from({ length: COUNT }, (_, k) => `restart-${k}@example.com`),
});
console.log(`Scheduled ${COUNT} emails, first due ${startTime.toISOString()} (in ${LEAD_MS / 1000}s)`);

await sleep(15_000);
const early = await prisma.email.count({ where: { campaignId, status: "sent" } });
console.log(`\n>>> KILLING api + worker (SIGKILL) at ${new Date().toISOString()} with ${early} sent`);
await Promise.all([killHard(api), killHard(worker)]);
await sleep(DOWNTIME_MS);
console.log(`>>> RESTARTING after ${DOWNTIME_MS / 1000}s of downtime\n`);
api = startBackend("server", apiEnv);
worker = startBackend("worker");

const finishBy = startTime.getTime() + COUNT * GAP_MS + 90_000;
while (Date.now() < finishBy) {
  const sent = await prisma.email.count({ where: { campaignId, status: "sent" } });
  process.stdout.write(`\r  sent ${sent}/${COUNT}   `);
  if (sent === COUNT) break;
  await sleep(2000);
}
await sleep(10_000); // a duplicate send would show up here
console.log("\n");

const rows = await prisma.email.findMany({ where: { campaignId }, orderBy: { sequence: "asc" } });
const late = rows.map((r) => (r.sentAt ? r.sentAt.getTime() - r.scheduledAt.getTime() : NaN));
check(early === 0, "nothing was sent before the kill (all emails were still in the future)");
check(rows.every((r) => r.status === "sent"), `all ${COUNT} emails sent after the restart`, rows.map((r) => r.status).join(","));
check(rows.every((r) => r.sentAt && r.sentAt.getTime() >= startTime.getTime() - 1000), "none was sent before its scheduled time (nothing restarted early)");
check(late.every((ms) => ms <= ON_TIME_MS), `every email sent on time (lateness ms: ${late.join(", ")}; limit ${ON_TIME_MS})`);
check(rows.every((r) => sink.deliveries.get(`<${r.id}@reachinbox.local>`) === 1), "every email delivered exactly once at the SMTP server");
const total = [...sink.deliveries.values()].reduce((a, b) => a + b, 0);
check(total === COUNT, `SMTP server received ${total} messages, expected ${COUNT}`);

await Promise.all([killHard(api), killHard(worker)]);
const ids = rows.map((r) => r.id);
await prisma.campaign.delete({ where: { id: campaignId } });
await prisma.sender.delete({ where: { id: sender.id } });
await prisma.user.delete({ where: { id: user.id } });
await Promise.all(ids.map((id) => emailQueue.remove(id).catch(() => 0)));
await sink.close();
await Promise.all([prisma.$disconnect(), emailQueue.close(), redis.quit()]);
console.log(exitCode() === 0 ? "\nALL CHECKS PASSED" : "\nSOME CHECKS FAILED");
process.exit(exitCode());
