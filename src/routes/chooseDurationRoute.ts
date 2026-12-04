import express, { type NextFunction, type Request, type Response } from "express";
import { resolvePendingDecision } from "../services/decisionStore.ts";
import { isValidTrustDuration } from "../services/hipeApi.ts";
import { clientIp } from "../middlewares/clientIp.ts";
import { CHOOSE_DURATION_PATH } from "../paths.ts";

/**
 * JSON parsing confined to this single route.
 *
 * Why not mount `express.json()` globally in app.ts: if JSON parsing
 * were active on EVERY route, an attacker sending a malformed JSON body
 * to any URL (including a sequence attempt) would trigger a parsing
 * error handled by Express's default handler, which answers `400` with
 * an error message distinct from the usual silent `404` — an
 * information leak that would break the invisibility of the whole app.
 */
const parseJson = express.json({ limit: "2kb" });

/**
 * Handles POST /choose-duration.
 *
 * Deliberately a plain middleware (like successRoute) rather than an
 * Express Router: a Router answers `200 Allow: POST` by itself to an
 * `OPTIONS` request on this path, which would tell it apart from a
 * random URL.
 *
 * The invisibility principle applies HERE TOO: anyone can reach this
 * path, whether or not they completed the sequence. Only a valid choice
 * for a pending decision, sent from the same IP, gets a response of its
 * own. Everything else (missing, malformed or oversized body, unknown
 * duration, unknown, already resolved, expired or foreign decision)
 * falls through to the silent catch-all: an observer cannot tell this
 * path from a random URL. The success page does not need the details:
 * it handles every failure the same way (choice no longer valid).
 */
export function chooseDurationRoute(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== "POST" || req.path !== CHOOSE_DURATION_PATH) {
    next();
    return;
  }

  parseJson(req, res, (parseError?: unknown) => {
    // Malformed or oversized body, or refused encoding: no 400/413, the
    // request goes on to the catch-all like a random URL.
    if (parseError) {
      next();
      return;
    }

    const body: unknown = req.body;
    const decisionId = (body as { decisionId?: unknown } | undefined)?.decisionId;
    const duration = (body as { duration?: unknown } | undefined)?.duration;

    if (
      typeof decisionId !== "string" ||
      !isValidTrustDuration(duration) ||
      !resolvePendingDecision(decisionId, clientIp(res), duration)
    ) {
      next();
      return;
    }

    res.status(200).json({ ok: true });
  });
}
