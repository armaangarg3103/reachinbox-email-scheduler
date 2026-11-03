import { createApp } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { logger } from "./logger.js";
import { emailQueue } from "./queue/emailQueue.js";
import { redis } from "./queue/rateLimit.js";
import { reconcile } from "./queue/reconcile.js";
import { ensureIndex } from "./search.js";

const server = createApp().listen(config.PORT, () => logger.info({ port: config.PORT }, "api listening"));

// Once per boot, not a timer: re-creates jobs lost while Redis or the app was down.
ensureIndex().catch((err: unknown) => logger.error({ err }, "elasticsearch index setup failed"));
reconcile().catch((err: unknown) => logger.error({ err }, "reconciliation failed"));

// Graceful shutdown: stop accepting connections, let in-flight requests finish, then close Redis and the DB pool.
function shutdown(signal: string): void {
  logger.info({ signal }, "api shutting down");
  server.close(async () => {
    await emailQueue.close();
    await redis.quit();
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
