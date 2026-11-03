import assert from "node:assert/strict";
import { test } from "vitest";
import { parseConfig } from "./config.js";
import { testEnv } from "./test/env.js";

test("applies defaults and coerces numbers", () => {
  const cfg = parseConfig({ ...testEnv, WORKER_CONCURRENCY: "3" });
  assert.equal(cfg.WORKER_CONCURRENCY, 3);
  assert.equal(cfg.PORT, 4000);
  assert.equal(cfg.MIN_DELAY_BETWEEN_EMAILS_MS, 2000);
  assert.equal(cfg.MAX_EMAILS_PER_HOUR_PER_SENDER, 200);
});

test("rejects a missing required variable", () => {
  const { DATABASE_URL: _omit, ...rest } = testEnv;
  assert.throws(() => parseConfig(rest), /DATABASE_URL/);
});

test("rejects a zero minimum delay so slots can never tie", () => {
  assert.throws(() => parseConfig({ ...testEnv, MIN_DELAY_BETWEEN_EMAILS_MS: "0" }), /MIN_DELAY_BETWEEN_EMAILS_MS/);
});

test("rejects a short session secret and a malformed encryption key", () => {
  assert.throws(() => parseConfig({ ...testEnv, SESSION_SECRET: "short" }), /SESSION_SECRET/);
  assert.throws(() => parseConfig({ ...testEnv, SENDER_SECRET_KEY: "abc" }), /SENDER_SECRET_KEY/);
});
