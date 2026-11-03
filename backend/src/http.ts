import type { ErrorRequestHandler } from "express";
import { z, ZodError } from "zod";
import { logger } from "./logger.js";

// An error that carries the HTTP status the client should see.
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Reads the status off express/body-parser errors (bad JSON, body too large) that are safe to show the client.
function exposedStatus(err: unknown): number | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const { status, expose } = err as { status?: unknown; expose?: unknown };
  return expose === true && typeof status === "number" ? status : undefined;
}

// Last middleware: maps zod errors to 400, HttpErrors to their status, and anything else to a logged 500.
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: "validation failed", issues: z.flattenError(err) });
  } else if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
  } else if (exposedStatus(err)) {
    res.status(exposedStatus(err)!).json({ error: (err as Error).message });
  } else {
    logger.error({ err }, "unhandled error");
    res.status(500).json({ error: "internal error" });
  }
};
