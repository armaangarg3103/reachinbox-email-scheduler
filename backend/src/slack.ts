import { randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { currentUserId } from "./auth.js";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { logger } from "./logger.js";
import { redis } from "./queue/rateLimit.js";

const REDIRECT_URI = `${config.BACKEND_PUBLIC_URL}/api/slack/callback`;
const STATE_TTL_S = 10 * 60;

const oauthResponse = z.object({
  ok: z.literal(true),
  team: z.object({ name: z.string() }),
  incoming_webhook: z.object({ url: z.url(), channel: z.string() }),
});

// Routes that need a logged-in user (mounted behind requireAuth).
export const slackRouter = Router();

// GET /api/slack/connect: binds a random state to the user in Redis (10 min, one use) and sends the browser to Slack.
// The state lives in Redis, not the session, because the callback arrives on the public tunnel domain without our cookie.
slackRouter.get("/connect", async (req, res) => {
  const state = randomBytes(24).toString("base64url");
  await redis.set(`slack:state:${state}`, currentUserId(req), "EX", STATE_TTL_S);
  const url = new URL("https://slack.com/oauth/v2/authorize");
  url.search = new URLSearchParams({
    client_id: config.SLACK_CLIENT_ID,
    scope: "incoming-webhook",
    state,
    redirect_uri: REDIRECT_URI,
  }).toString();
  res.redirect(url.toString());
});

// GET /api/slack/status: whether the user has a (working) Slack connection; never exposes the webhook URL.
slackRouter.get("/status", async (req, res) => {
  const conn = await prisma.slackConnection.findUnique({ where: { userId: currentUserId(req) } });
  res.json(conn ? { connected: true, active: conn.active, teamName: conn.teamName, channel: conn.channel } : { connected: false });
});

// DELETE /api/slack/disconnect: forgets the webhook.
slackRouter.delete("/disconnect", async (req, res) => {
  await prisma.slackConnection.deleteMany({ where: { userId: currentUserId(req) } });
  res.status(204).end();
});

// Public route (no session): Slack redirects here. The one-time state identifies the user (GETDEL = single use);
// then the code is exchanged via oauth.v2.access and the webhook is upserted for that user.
export const slackCallbackRouter = Router();
slackCallbackRouter.get("/callback", async (req, res) => {
  const done = (result: string) => res.redirect(`${config.FRONTEND_URL}/dashboard?slack=${result}`);
  const { code, state } = req.query;
  if (typeof code !== "string" || typeof state !== "string") return done("error");
  const userId = await redis.getdel(`slack:state:${state}`);
  if (!userId) return done("error");

  const exchange = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    body: new URLSearchParams({ client_id: config.SLACK_CLIENT_ID, client_secret: config.SLACK_CLIENT_SECRET, code, redirect_uri: REDIRECT_URI }),
    signal: AbortSignal.timeout(10_000),
  });
  const parsed = oauthResponse.safeParse(await exchange.json());
  if (!parsed.success) {
    logger.warn({ userId }, "slack oauth exchange failed");
    return done("error");
  }
  const data = { webhookUrl: parsed.data.incoming_webhook.url, channel: parsed.data.incoming_webhook.channel, teamName: parsed.data.team.name, active: true };
  await prisma.slackConnection.upsert({ where: { userId }, update: data, create: { userId, ...data } });
  done("connected");
});

export interface RateLimitHit {
  userId: string;
  senderId: string;
  senderEmail: string;
  windowEnd: Date; // first ms of the window the emails moved to
  delayedCount: number;
}

// Posts "sender hit its hourly limit" to the user's Slack webhook, at most once per sender per hour window.
// Reads the connection fresh each time (connecting later just works); no connection = no-op. A revoked webhook
// (403/404/410) marks the connection inactive. Never throws: Slack trouble must not affect sending.
export async function notifyRateLimitHit(hit: RateLimitHit): Promise<void> {
  try {
    const conn = await prisma.slackConnection.findUnique({ where: { userId: hit.userId } });
    if (!conn?.active) return;
    const hourWindow = Math.floor(hit.windowEnd.getTime() / 3_600_000) - 1;
    const key = `slack:notified:${hit.senderId}:${hourWindow}`;
    if ((await redis.set(key, "1", "EX", 2 * 3600, "NX")) !== "OK") return;

    const res = await fetch(conn.webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text:
          `:warning: Sender *${hit.senderEmail}* hit its hourly sending limit. ` +
          `${hit.delayedCount} email(s) are delayed and will resume at ${hit.windowEnd.toISOString().slice(11, 16)} UTC.`,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if ([403, 404, 410].includes(res.status)) {
      await prisma.slackConnection.update({ where: { id: conn.id }, data: { active: false } });
      logger.warn({ userId: hit.userId, status: res.status }, "slack webhook revoked; connection marked inactive");
    } else if (!res.ok) {
      await redis.del(key); // transient failure: let the next delayed email try again
      logger.warn({ userId: hit.userId, status: res.status }, "slack notification failed");
    }
  } catch (err) {
    logger.error({ err, userId: hit.userId }, "slack notification error");
  }
}
