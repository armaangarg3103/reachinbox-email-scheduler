import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createApp } from "./app.js";
import { encryptSecret } from "./crypto.js";
import { prisma } from "./db.js";
import { emailQueue } from "./queue/emailQueue.js";
import { redis } from "./queue/rateLimit.js";
import { EMAIL_INDEX, ensureIndex, es } from "./search.js";

const app = createApp();
const ALICE = "55555555-5555-4555-8555-555555555555";
const BOB = "66666666-6666-4666-8666-666666666666";

// Creates a user with one sender.
async function user(id: string): Promise<void> {
  await prisma.user.create({ data: { id, googleId: `g-${id}`, name: id, email: `${id}@x.com` } });
  await prisma.sender.create({ data: { userId: id, name: "s", fromEmail: "s@x.com", smtpUser: "u", smtpPassEncrypted: encryptSecret("p") } });
}

// Schedules a campaign for `userId` through the real API.
async function campaign(userId: string, subject: string, recipients: string[]): Promise<void> {
  await request(app)
    .post("/api/campaigns")
    .set("x-test-user-id", userId)
    .send({ subject, body: "<p>hi</p>", recipients, startTime: new Date(Date.now() + 3_600_000).toISOString(), delayBetweenMs: 2000, hourlyLimit: 100 })
    .expect(201);
}

// Polls ES (after a refresh) until the index holds `n` documents; indexing on create is fire-and-forget.
async function waitForDocs(n: number): Promise<void> {
  for (let i = 0; i < 100; i++) {
    await es.indices.refresh({ index: EMAIL_INDEX });
    if ((await es.count({ index: EMAIL_INDEX })).count === n) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("documents never indexed");
}

beforeAll(async () => {
  await prisma.user.deleteMany();
  await emailQueue.obliterate({ force: true });
  await es.indices.delete({ index: EMAIL_INDEX, ignore_unavailable: true });
  await ensureIndex();
  await user(ALICE);
  await user(BOB);
  await campaign(ALICE, "Quarterly invoice", ["billing@acme.com", "ceo@acme.com"]);
  await campaign(ALICE, "Team lunch", ["team@acme.com"]);
  await campaign(BOB, "Quarterly invoice", ["bob-client@acme.com"]);
  await waitForDocs(4);
});

afterAll(async () => {
  await prisma.user.deleteMany();
  await emailQueue.close();
  await redis.quit();
  await es.close();
  await prisma.$disconnect();
});

test("emails are indexed on create and search is scoped to the caller", async () => {
  const res = await request(app).get("/api/emails/search?q=invoice").set("x-test-user-id", ALICE).expect(200);
  expect(res.body.total).toBe(2);
  expect(res.body.items.map((e: { recipient: string }) => e.recipient).sort()).toEqual(["billing@acme.com", "ceo@acme.com"]);
});

test("matches recipients and filters by status", async () => {
  const byRecipient = await request(app).get("/api/emails/search?q=team@acme.com").set("x-test-user-id", ALICE).expect(200);
  expect(byRecipient.body.items[0].recipient).toBe("team@acme.com");

  const sent = await request(app).get("/api/emails/search?status=sent").set("x-test-user-id", ALICE).expect(200);
  expect(sent.body.total).toBe(0);
  const scheduled = await request(app).get("/api/emails/search?status=scheduled").set("x-test-user-id", ALICE).expect(200);
  expect(scheduled.body.total).toBe(3);

  await request(app).get("/api/emails/search?status=bogus").set("x-test-user-id", ALICE).expect(400);
});

test("Bull Board is mounted and requires a logged-in user", async () => {
  await request(app).get("/admin/queues").set("x-test-user-id", ALICE).expect(200);
  await request(app).get("/admin/queues").set("x-test-user-id", "77777777-7777-4777-8777-777777777777").expect(401);
});
