import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import cors from "cors";
import express from "express";
import { emailQueue } from "./queue/emailQueue.js";
import { authRouter, currentUserId, requireAuth, sessionMiddleware } from "./auth.js";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { errorHandler } from "./http.js";
import { logger } from "./logger.js";
import { campaignsRouter } from "./routes/campaigns.js";
import { emailsRouter } from "./routes/emails.js";
import { sendersRouter } from "./routes/senders.js";
import { slackCallbackRouter, slackRouter } from "./slack.js";

// Builds the Express app without listening, so tests can drive it with supertest.
export function createApp(): express.Express {
  const app = express();
  if (config.NODE_ENV === "production") app.set("trust proxy", 1); // secure cookies behind a TLS-terminating proxy
  app.use(cors({ origin: config.FRONTEND_URL, credentials: true }));
  app.use(express.json({ limit: "2mb" }));
  app.use(sessionMiddleware);
  app.use("/auth", authRouter);

  // Health check: answers 200 only when Postgres responds to a trivial query, otherwise 503.
  app.get("/health", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ ok: true });
    } catch (err) {
      logger.error({ err }, "health check failed");
      res.status(503).json({ ok: false });
    }
  });

  // Bull Board: live queue dashboard, behind the same login as the API.
  const board = new ExpressAdapter().setBasePath("/admin/queues");
  createBullBoard({ queues: [new BullMQAdapter(emailQueue)], serverAdapter: board });
  app.use("/admin/queues", requireAuth, board.getRouter() as express.Router);

  app.use("/api/slack", slackCallbackRouter); // Slack redirect: no session cookie on the tunnel domain
  app.use("/api", requireAuth);
  app.use("/api/slack", slackRouter);
  // GET /api/me: the logged-in user's profile for the header.
  app.get("/api/me", async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: currentUserId(req) } });
    res.json({ name: user.name, email: user.email, avatar: user.avatarUrl });
  });
  app.use("/api/campaigns", campaignsRouter);
  app.use("/api/emails", emailsRouter);
  app.use("/api/senders", sendersRouter);

  app.use(errorHandler);
  return app;
}
