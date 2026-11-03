// Test-only environment: a separate Postgres database and Redis DB 1, so tests never touch dev data.
export const testEnv = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://reachinbox:reachinbox@localhost:5432/reachinbox_test",
  REDIS_URL: "redis://localhost:6379/1",
  ELASTIC_URL: "http://localhost:9200",
  ELASTIC_INDEX: "emails_test",
  GOOGLE_CLIENT_ID: "test",
  GOOGLE_CLIENT_SECRET: "test",
  SLACK_CLIENT_ID: "test",
  SLACK_CLIENT_SECRET: "test",
  SESSION_SECRET: "test-session-secret-at-least-32-chars",
  SENDER_SECRET_KEY: "a".repeat(64),
  FRONTEND_URL: "http://localhost:3000",
  BACKEND_PUBLIC_URL: "http://localhost:4000",
};
