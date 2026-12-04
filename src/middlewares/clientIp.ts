import type { NextFunction, Request, Response } from "express";
import { validClientIp } from "../services/ipUtils.ts";
import { silentNotFound } from "./silentNotFound.ts";

/**
 * Checks the client IP before any application logic: a request whose IP
 * is not a valid address (forged X-Forwarded-For, see `validClientIp`)
 * gets the uniform 404 right away, without touching the sequence. The
 * following middlewares read the IP through `clientIp(res)`.
 */
export function requireValidClientIp(req: Request, res: Response, next: NextFunction): void {
  const ip = validClientIp(req.ip);
  if (ip === null) {
    silentNotFound(req, res);
    return;
  }
  res.locals["clientIp"] = ip;
  next();
}

/** IP checked and normalised by `requireValidClientIp`. */
export function clientIp(res: Response): string {
  const ip = res.locals["clientIp"];
  if (typeof ip !== "string") {
    throw new Error("clientIp read before requireValidClientIp");
  }
  return ip;
}
