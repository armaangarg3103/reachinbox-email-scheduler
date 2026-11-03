import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.js";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { prisma } from "./db.js";
import { emailQueue } from "./queue/emailQueue.js";
import { redis } from "./queue/rateLimit.js";

vi.mock("nodemailer", () => ({
  createTestAccount: vi.fn(async () => ({
    user: "fake.user@ethereal.email",
    pass: "plain-smtp-pass",
    smtp: { host: "smtp.ethereal.email", port: 587, secure: false },
    imap: { host: "imap.ethereal.email", port: 993, secure: true },
    pop3: { host: "pop3.ethereal.email", port: 995, secure: true },
    web: "https://ethereal.email",
  })),
}));

const app = createApp();
const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
let aliceSenderId = "";
let bobSenderId = "";

// Creates a user with one sender directly in the DB and returns the sender id.
async function userWithSender(id: string, email: string): Promise<string> {
  await prisma.user.create({ data: { id, googleId: `g-${id}`, name: email, email } });
  const sender = await prisma.sender.create({
    data: { userId: id, name: "s", fromEmail: `s-${email}`, smtpUser: "u", smtpPassEncrypted: encryptSecret("p") },
  });
  return sender.id;
}

// Builds a valid campaign body; individual tests override fields.
function campaign(overrides: Record<string, unknown> = {}) {
  return {
    subject: "Hello",
    body: "<p>Hi</p>",
    recipients: ["a@x.com", "b@x.com"],
    startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    delayBetweenMs: 2000,
    hourlyLimit: 200,
    ...overrides,
  };
}

beforeAll(async () => {
  await prisma.user.deleteMany();
  aliceSenderId = await userWithSender(ALICE, "alice@x.com");
  bobSenderId = await userWithSender(BOB, "bob@x.com");
});

beforeEach(async () => {
  await prisma.campaign.deleteMany();
  await emailQueue.obliterate({ force: true });
});

afterAll(async () => {
  await prisma.user.deleteMany();
  await emailQueue.close();
  await redis.quit();
  await prisma.$disconnect();
});

test("POST /api/campaigns writes rows and one delayed job per unique recipient", async () => {
  const start = Date.now() + 60 * 60 * 1000;
  const res = await request(app)
    .post("/api/campaigns")
    .set("x-test-user-id", ALICE)
    .send(campaign({ recipients: ["A@x.com", "b@x.com", "a@x.com", "c@x.com"], startTime: new Date(start).toISOString() }))
    .expect(201);

  expect(res.body.emailCount).toBe(3);
  const emails = await prisma.email.findMany({ orderBy: { sequence: "asc" } });
  expect(emails.map((e) => e.recipient)).toEqual(["a@x.com", "b@x.com", "c@x.com"]);
  expect(emails.map((e) => e.scheduledAt.getTime())).toEqual([start, start + 2000, start + 4000]);
  expect(emails.every((e) => e.status === "scheduled")).toBe(true);

  for (const email of emails) {
    const job = await emailQueue.getJob(email.id);
    expect(job?.data).toEqual({ emailId: email.id });
    expect(await job?.getState()).toBe("delayed");
    expect(job?.opts.attempts).toBe(3);
    // delay = sendAt - now at enqueue time, so it lands within a few seconds of the planned slot
    expect(Math.abs(job!.timestamp + job!.delay - email.scheduledAt.getTime())).toBeLessThan(5000);
  }
});

test("re-adding a job with the same jobId is a no-op", async () => {
  await request(app).post("/api/campaigns").set("x-test-user-id", ALICE).send(campaign()).expect(201);
  const email = await prisma.email.findFirstOrThrow();
  await emailQueue.add("send", { emailId: email.id }, { jobId: email.id, delay: 0 });
  expect(await emailQueue.getDelayedCount()).toBe(2);
  expect(await emailQueue.getWaitingCount()).toBe(0);
});

test("a start time in the past enqueues with delay 0", async () => {
  await request(app)
    .post("/api/campaigns")
    .set("x-test-user-id", ALICE)
    .send(campaign({ recipients: ["a@x.com"], startTime: new Date(Date.now() - 60_000).toISOString() }))
    .expect(201);
  const email = await prisma.email.findFirstOrThrow();
  expect(await (await emailQueue.getJob(email.id))?.getState()).toBe("waiting");
});

test("rejects invalid recipients, bad bodies and timezone-less times without writing anything", async () => {
  await request(app).post("/api/campaigns").set("x-test-user-id", ALICE).send(campaign({ recipients: ["ok@x.com", "nope"] })).expect(400);
  await request(app).post("/api/campaigns").set("x-test-user-id", ALICE).send(campaign({ hourlyLimit: 0 })).expect(400);
  await request(app).post("/api/campaigns").set("x-test-user-id", ALICE).send(campaign({ startTime: "2030-01-01T10:00:00" })).expect(400);
  await request(app).post("/api/campaigns").set("x-test-user-id", ALICE).set("content-type", "application/json").send("{bad json").expect(400);
  expect(await prisma.campaign.count()).toBe(0);
  expect(await emailQueue.count()).toBe(0);
});

test("rejects another user's sender", async () => {
  await request(app).post("/api/campaigns").set("x-test-user-id", ALICE).send(campaign({ senderId: bobSenderId })).expect(404);
});

test("uses the caller's own sender when senderId is omitted", async () => {
  await request(app).post("/api/campaigns").set("x-test-user-id", ALICE).send(campaign()).expect(201);
  expect((await prisma.campaign.findFirstOrThrow()).senderId).toBe(aliceSenderId);
});

test("schedules 1200 recipients through chunked inserts and addBulk", async () => {
  const recipients = Array.from({ length: 1200 }, (_, i) => `user${i}@x.com`);
  await request(app).post("/api/campaigns").set("x-test-user-id", ALICE).send(campaign({ recipients })).expect(201);
  expect(await prisma.email.count()).toBe(1200);
  expect(await emailQueue.getDelayedCount()).toBe(1200);
});

test("GET /api/emails paginates per tab and only shows the caller's emails", async () => {
  const recipients = Array.from({ length: 5 }, (_, i) => `r${i}@x.com`);
  await request(app).post("/api/campaigns").set("x-test-user-id", ALICE).send(campaign({ recipients })).expect(201);
  await request(app).post("/api/campaigns").set("x-test-user-id", BOB).send(campaign({ recipients: ["bob-only@x.com"] })).expect(201);
  await prisma.email.updateMany({ where: { recipient: "r4@x.com" }, data: { status: "sent", sentAt: new Date() } });

  const page2 = await request(app).get("/api/emails?status=scheduled&page=2&limit=2").set("x-test-user-id", ALICE).expect(200);
  expect(page2.body.total).toBe(4);
  expect(page2.body.items.map((e: { recipient: string }) => e.recipient)).toEqual(["r2@x.com", "r3@x.com"]);
  expect(page2.body.items[0].campaign.subject).toBe("Hello");

  const sent = await request(app).get("/api/emails?status=sent").set("x-test-user-id", ALICE).expect(200);
  expect(sent.body.items.map((e: { recipient: string }) => e.recipient)).toEqual(["r4@x.com"]);

  await request(app).get("/api/emails?status=bogus").set("x-test-user-id", ALICE).expect(400);
});

test("unknown users are rejected", async () => {
  await request(app).get("/api/emails").set("x-test-user-id", "33333333-3333-4333-8333-333333333333").expect(401);
});

test("POST /api/senders stores an Ethereal account with the password encrypted; GET hides credentials", async () => {
  const created = await request(app).post("/api/senders").set("x-test-user-id", ALICE).send({ name: "Main" }).expect(201);
  expect(created.body).toMatchObject({ name: "Main", fromEmail: "fake.user@ethereal.email" });

  const row = await prisma.sender.findUniqueOrThrow({ where: { id: created.body.id } });
  expect(row.smtpPassEncrypted).not.toContain("plain-smtp-pass");
  expect(decryptSecret(row.smtpPassEncrypted)).toBe("plain-smtp-pass");

  const list = await request(app).get("/api/senders").set("x-test-user-id", ALICE).expect(200);
  expect(list.body).toHaveLength(2);
  for (const sender of list.body) expect(Object.keys(sender).sort()).toEqual(["createdAt", "fromEmail", "id", "name"]);
});
