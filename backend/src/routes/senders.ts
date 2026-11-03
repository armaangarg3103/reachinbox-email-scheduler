import { Router } from "express";
import { z } from "zod";
import { currentUserId } from "../auth.js";
import { prisma } from "../db.js";
import { createEtherealSender, senderPublicFields } from "../senders.js";

export const sendersRouter = Router();

const createSenderBody = z.object({ name: z.string().trim().min(1).max(100).optional() });

// GET /api/senders: the caller's senders, oldest first, without SMTP credentials.
sendersRouter.get("/", async (req, res) => {
  const senders = await prisma.sender.findMany({
    where: { userId: currentUserId(req) },
    orderBy: { createdAt: "asc" },
    select: senderPublicFields,
  });
  res.json(senders);
});

// POST /api/senders: creates a new Ethereal account and stores it as a sender for the caller.
sendersRouter.post("/", async (req, res) => {
  const { name } = createSenderBody.parse(req.body ?? {});
  res.status(201).json(await createEtherealSender(currentUserId(req), name ?? "Ethereal sender"));
});
