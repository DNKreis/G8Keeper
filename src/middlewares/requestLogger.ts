import type { NextFunction, Request, Response } from "express";
import { describePath, httpResponses, logger } from "../observability.ts";

/** A forged IP can be any string: only its beginning is kept. */
const MAX_LOGGED_IP = 64;

/**
 * Lightweight logging: source IP + method + path + returned HTTP status,
 * without filtering, as JSON (one line per request).
 *
 * Logs may be centralised and read by others, so the path goes through
 * `describePath` (see observability.ts): a secret sequence segment is
 * replaced with "<step>" and the query string (the success page's
 * anti-replay token) is NEVER logged. The sequence engine's result
 * (res.locals.sequenceResult) is added.
 *
 * Execution order matters:
 * This middleware is mounted before the routes, but it does NOT log
 * right away. It listens to the response's `finish` event, which fires
 * once the response has been sent — i.e. AFTER the route has finished
 * its work (token consumption, redirect, etc.).
 *
 * Caveat: `finish` means Node has finished writing the response to the
 * socket, not that the client actually received it.
 *
 * Other deliberate choices:
 * - No user agent, no headers, no body: "lightweight" logging.
 * - `req.ip` only gives the real client IP because `trust proxy` is
 *   configured (see app.ts).
 */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  res.on("finish", () => {
    httpResponses.inc({ status: String(res.statusCode) });
    logger.info(
      {
        event: "request",
        ip: (req.ip ?? "unknown").slice(0, MAX_LOGGED_IP),
        method: req.method,
        path: describePath(req.path),
        status: res.statusCode,
        sequence: res.locals["sequenceResult"] as string | undefined,
      },
      "request",
    );
  });

  next();
}
