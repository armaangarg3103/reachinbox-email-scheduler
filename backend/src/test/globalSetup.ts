import { execSync } from "node:child_process";
import { testEnv } from "./env.js";

// Runs once before all test files: creates the test database if needed and applies every migration to it.
export default function setup(): void {
  execSync("npx prisma migrate deploy", {
    env: { ...process.env, DATABASE_URL: testEnv.DATABASE_URL },
    stdio: "inherit",
  });
}
