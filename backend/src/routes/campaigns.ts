import { Router } from "express";
import { currentUserId } from "../auth.js";
import { createCampaignBody, scheduleCampaign } from "../campaigns/scheduleCampaign.js";

export const campaignsRouter = Router();

// POST /api/campaigns: validates the body and schedules one delayed send per unique recipient.
campaignsRouter.post("/", async (req, res) => {
  const input = createCampaignBody.parse(req.body);
  res.status(201).json(await scheduleCampaign(currentUserId(req), input));
});
