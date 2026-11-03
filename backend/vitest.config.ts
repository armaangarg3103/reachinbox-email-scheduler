import { defineConfig } from "vitest/config";
import { testEnv } from "./src/test/env.js";

export default defineConfig({
  test: {
    env: testEnv,
    globalSetup: "./src/test/globalSetup.ts",
    // Integration tests share one database and one Redis, so files run one at a time.
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
