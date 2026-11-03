import { prisma } from "./db.js";
import { logger } from "./logger.js";
import { createEtherealSender } from "./senders.js";

const SENDER_COUNT = 3;
const DEMO_USER_ID = "00000000-0000-4000-8000-000000000001";

// Creates the demo user (the auth stub's default) and tops it up to three Ethereal senders; safe to re-run.
async function main(): Promise<void> {
  await prisma.user.upsert({
    where: { id: DEMO_USER_ID },
    update: {},
    create: { id: DEMO_USER_ID, googleId: "demo", name: "Oliver Brown", email: "oliver.brown@domain.io" },
  });
  const existing = await prisma.sender.count({ where: { userId: DEMO_USER_ID } });
  for (let i = existing; i < SENDER_COUNT; i++) {
    const sender = await createEtherealSender(DEMO_USER_ID, `Ethereal sender ${i + 1}`);
    logger.info({ sender }, "seeded sender");
  }
  logger.info({ userId: DEMO_USER_ID }, "seed complete");
}

await main().finally(() => prisma.$disconnect());
