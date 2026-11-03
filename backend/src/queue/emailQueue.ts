import { Queue } from "bullmq";
import { createRedis } from "../redis.js";

export const EMAIL_QUEUE = "emails";
export const SEND_JOB = "send";

export interface EmailJobData {
  emailId: string;
  slotAt?: number; // set while the job waits for its reserved min-gap slot
}

const DAY_S = 24 * 60 * 60;

// Producer side of the email queue. Every job uses jobId = email id, so adding the same email twice is a no-op.
export const emailQueue = new Queue<EmailJobData>(EMAIL_QUEUE, {
  connection: createRedis(),
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 30_000 },
    // Age-based cleanup keeps Bull Board useful; Postgres stays the record of what was sent.
    removeOnComplete: { age: 7 * DAY_S },
    removeOnFail: { age: 30 * DAY_S },
  },
});
