import { prisma } from "./db.js";
import { logger } from "./logger.js";
import { EMAIL_INDEX, bulkIndex, docInclude, ensureIndex, es } from "./search.js";

// Rebuilds the emails index from Postgres: drops it, recreates the mapping, and bulk-indexes every row.
async function reindex(): Promise<void> {
  await es.indices.delete({ index: EMAIL_INDEX, ignore_unavailable: true });
  await ensureIndex();
  let total = 0;
  let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.email.findMany({
      orderBy: { id: "asc" },
      take: 1000,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: docInclude,
    });
    if (rows.length === 0) break;
    if (await bulkIndex(rows)) throw new Error("bulk indexing reported errors");
    total += rows.length;
    cursor = rows[rows.length - 1]!.id;
  }
  await es.indices.refresh({ index: EMAIL_INDEX });
  logger.info({ total }, "reindex done");
}

reindex()
  .catch((err: unknown) => {
    logger.error({ err }, "reindex failed");
    process.exitCode = 1;
  })
  .finally(() => es.close().then(() => prisma.$disconnect()));
