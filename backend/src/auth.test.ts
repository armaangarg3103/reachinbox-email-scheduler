import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createApp } from "./app.js";
import { prisma } from "./db.js";
import { emailQueue } from "./queue/emailQueue.js";
import { redis } from "./queue/rateLimit.js";

const app = createApp();
const USER = "88888888-8888-4888-8888-888888888888";

beforeAll(async () => {
  await prisma.user.deleteMany();
  await prisma.user.create({ data: { id: USER, googleId: "g-auth", name: "Ada", email: "ada@x.com", avatarUrl: "https://a/x.png" } });
});

afterAll(async () => {
  await prisma.user.deleteMany();
  await emailQueue.close();
  await redis.quit();
  await prisma.$disconnect();
});

test("/api and Bull Board reject requests without a session", async () => {
  await request(app).get("/api/me").expect(401);
  await request(app).get("/api/emails").expect(401);
  await request(app).get("/admin/queues").expect(401);
});

test("/auth/google redirects to Google's consent screen with our callback", async () => {
  const res = await request(app).get("/auth/google").expect(302);
  const url = new URL(res.headers.location!);
  expect(url.hostname).toBe("accounts.google.com");
  expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:4000/auth/google/callback");
  expect(url.searchParams.get("scope")).toBe("profile email");
});

test("GET /api/me returns the profile; CORS allows the frontend with credentials", async () => {
  const res = await request(app).get("/api/me").set("x-test-user-id", USER).set("origin", "http://localhost:3000").expect(200);
  expect(res.body).toEqual({ name: "Ada", email: "ada@x.com", avatar: "https://a/x.png" });
  expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
  expect(res.headers["access-control-allow-credentials"]).toBe("true");
});

test("POST /auth/logout clears the session cookie", async () => {
  const res = await request(app).post("/auth/logout").expect(204);
  expect(String(res.headers["set-cookie"])).toMatch(/^sid=;/);
});
