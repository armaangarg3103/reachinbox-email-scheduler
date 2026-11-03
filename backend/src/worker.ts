import { Worker } from "bullmq";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { logger } from "./logger.js";
import { EMAIL_QUEUE, type EmailJobData } from "./queue/emailQueue.js";
import { processEmail } from "./queue/processEmail.js";
import { redis } from "./queue/rateLimit.js";
import { createRedis } from "./redis.js";

const worker = new Worker<EmailJobData>(EMAIL_QUEUE, processEmail, {
  connection: createRedis({ maxRetriesPerRequest: null }),
  concurrency: config.WORKER_CONCURRENCY,
});

worker.on("ready", () => logger.info({ concurrency: config.WORKER_CONCURRENCY }, "worker ready"));
worker.on("failed", (job, err) => logger.warn({ jobId: job?.id, err: err.message }, "send attempt failed"));
worker.on("error", (err) => logger.error({ err }, "worker error"));

// Graceful shutdown: worker.close() waits for active jobs to finish before the process exits.
async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "worker shutting down");
  await worker.close();
  await redis.quit();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGINT", (s) => void shutdown(s));
process.on("SIGTERM", (s) => void shutdown(s));
