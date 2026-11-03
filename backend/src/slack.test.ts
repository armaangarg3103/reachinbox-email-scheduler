import request from "supertest";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "./app.js";
import { prisma } from "./db.js";
import { emailQueue } from "./queue/emailQueue.js";
import { redis } from "./queue/rateLimit.js";
import { notifyRateLimitHit } from "./slack.js";

const app = createApp();
const USER = "99999999-9999-4999-8999-999999999999";
const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);

const hit = { userId: USER, senderId: "s-1", senderEmail: "s@x.com", windowEnd: new Date("2030-01-01T11:00:00Z"), delayedCount: 3 };

// Stores a Slack connection for the test user.
async function connect(): Promise<void> {
  await prisma.slackConnection.create({ data: { userId: USER, webhookUrl: "https://hooks.slack.com/x", teamName: "T", channel: "#alerts" } });
}

beforeEach(async () => {
  await prisma.user.deleteMany();
  await prisma.user.create({ data: { id: USER, googleId: "g-slack", name: "u", email: "u@x.com" } });
  await redis.flushdb();
  fetchMock.mockReset();
});

afterAll(async () => {
  await prisma.user.deleteMany();
  await emailQueue.close();
  await redis.quit();
  await prisma.$disconnect();
});

test("connect redirects to Slack with a one-time state bound to the user", async () => {
  const res = await request(app).get("/api/slack/connect").set("x-test-user-id", USER).expect(302);
  const url = new URL(res.headers.location!);
  expect(url.origin + url.pathname).toBe("https://slack.com/oauth/v2/authorize");
  expect(url.searchParams.get("scope")).toBe("incoming-webhook");
  expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:4000/api/slack/callback");
  expect(await redis.get(`slack:state:${url.searchParams.get("state")}`)).toBe(USER);
});

test("callback exchanges the code, upserts the connection, and the state is single-use", async () => {
  await redis.set("slack:state:good", USER);
  fetchMock.mockResolvedValue(Response.json({ ok: true, team: { name: "Acme" }, incoming_webhook: { url: "https://hooks.slack.com/abc", channel: "#ops" } }));

  const res = await request(app).get("/api/slack/callback?code=c&state=good").expect(302);
  expect(res.headers.location).toBe("http://localhost:3000/dashboard?slack=connected");
  const status = await request(app).get("/api/slack/status").set("x-test-user-id", USER).expect(200);
  expect(status.body).toEqual({ connected: true, active: true, teamName: "Acme", channel: "#ops" });

  const replay = await request(app).get("/api/slack/callback?code=c&state=good").expect(302);
  expect(replay.headers.location).toBe("http://localhost:3000/dashboard?slack=error");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("callback with an unknown state never calls Slack", async () => {
  const res = await request(app).get("/api/slack/callback?code=c&state=forged").expect(302);
  expect(res.headers.location).toContain("slack=error");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("disconnect removes the connection", async () => {
  await connect();
  await request(app).delete("/api/slack/disconnect").set("x-test-user-id", USER).expect(204);
  expect((await request(app).get("/api/slack/status").set("x-test-user-id", USER)).body).toEqual({ connected: false });
});

test("notify is a no-op without a connection", async () => {
  await notifyRateLimitHit(hit);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("notify posts once per sender and hour window", async () => {
  await connect();
  fetchMock.mockResolvedValue(new Response("ok"));
  await notifyRateLimitHit(hit);
  await notifyRateLimitHit(hit);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as { text: string };
  expect(body.text).toContain("s@x.com");
  expect(body.text).toContain("11:00 UTC");
});

test("a revoked webhook marks the connection inactive and never throws", async () => {
  await connect();
  fetchMock.mockResolvedValue(new Response("no_service", { status: 404 }));
  await expect(notifyRateLimitHit(hit)).resolves.toBeUndefined();
  expect((await prisma.slackConnection.findUniqueOrThrow({ where: { userId: USER } })).active).toBe(false);

  fetchMock.mockRejectedValue(new Error("network down"));
  await expect(notifyRateLimitHit({ ...hit, senderId: "s-2" })).resolves.toBeUndefined();
});
