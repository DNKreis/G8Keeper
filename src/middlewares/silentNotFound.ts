import type { Request, Response } from "express";

/**
 * Invisibility principle: EVERY request that is not explicitly handled
 * gets exactly this neutral response. No body, no Content-Type, nothing
 * that varies depending on whether the URL "looks like" something known.
 */
export function silentNotFound(_req: Request, res: Response): void {
  res.status(404).end();
}
