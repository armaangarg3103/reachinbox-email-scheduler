import type { EmailStatus, Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { currentUserId } from "../auth.js";
import { prisma } from "../db.js";
import { searchEmails } from "../search.js";

export const emailsRouter = Router();

const listQuery = z.object({
  status: z.enum(["scheduled", "sent"]).default("scheduled"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// Dashboard tabs: "scheduled" = not finished yet, "sent" = finished (sent or failed).
const TAB_STATUSES: Record<"scheduled" | "sent", EmailStatus[]> = {
  scheduled: ["scheduled", "processing", "rate_limited_delayed"],
  sent: ["sent", "failed"],
};

const TAB_ORDER: Record<"scheduled" | "sent", Prisma.EmailOrderByWithRelationInput[]> = {
  scheduled: [{ scheduledAt: "asc" }, { sequence: "asc" }],
  sent: [{ sentAt: { sort: "desc", nulls: "last" } }, { scheduledAt: "desc" }],
};

const searchQuery = z.object({
  q: z.string().trim().max(500).default(""),
  status: z.enum(["scheduled", "processing", "sent", "failed", "rate_limited_delayed"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// GET /api/emails/search?q=&status=: full-text search (Elasticsearch) over the caller's emails.
emailsRouter.get("/search", async (req, res) => {
  const { q, status, limit } = searchQuery.parse(req.query);
  res.json(await searchEmails(currentUserId(req), q, status, limit));
});

// GET /api/emails?status=scheduled|sent&page&limit: one page of the caller's emails for a dashboard tab.
emailsRouter.get("/", async (req, res) => {
  const { status, page, limit } = listQuery.parse(req.query);
  const where: Prisma.EmailWhereInput = {
    status: { in: TAB_STATUSES[status] },
    campaign: { userId: currentUserId(req) },
  };
  const [items, total] = await prisma.$transaction([
    prisma.email.findMany({
      where,
      orderBy: TAB_ORDER[status],
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        recipient: true,
        status: true,
        scheduledAt: true,
        sentAt: true,
        error: true,
        campaign: { select: { id: true, subject: true, body: true } },
      },
    }),
    prisma.email.count({ where }),
  ]);
  res.json({ items, page, limit, total });
});
