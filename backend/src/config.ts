import { existsSync } from "node:fs";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  ELASTIC_URL: z.url(),
  ELASTIC_INDEX: z.string().min(1).default("emails"),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).default(5),
  // min 1 so no two slots of a sender are ever equal (see docs/ARCHITECTURE.md §5)
  MIN_DELAY_BETWEEN_EMAILS_MS: z.coerce.number().int().min(1).default(2000),
  MAX_EMAILS_PER_HOUR_PER_SENDER: z.coerce.number().int().min(1).default(200),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  // defaults to BACKEND_PUBLIC_URL/auth/google/callback; set to localhost while BACKEND_PUBLIC_URL is a tunnel,
  // so the session cookie lands on the same host as the frontend
  GOOGLE_CALLBACK_URL: z.url().optional(),
  SLACK_CLIENT_ID: z.string().min(1),
  SLACK_CLIENT_SECRET: z.string().min(1),
  SESSION_SECRET: z.string().min(32),
  // 32-byte AES-256-GCM key (64 hex chars) that encrypts sender SMTP passwords at rest
  SENDER_SECRET_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, "must be 64 hex characters"),
  FRONTEND_URL: z.url(),
  BACKEND_PUBLIC_URL: z.url(),
});

export type Config = z.infer<typeof envSchema>;

// Validates a raw env object against the schema; throws one readable error listing every bad variable.
export function parseConfig(env: Record<string, string | undefined>): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  return result.data;
}

// Real env vars win: loadEnvFile never overwrites a variable that is already set.
if (existsSync(".env")) process.loadEnvFile(".env");

export const config = parseConfig(process.env);
