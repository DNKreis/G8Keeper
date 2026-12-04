import type { NextFunction, Request, Response } from "express";
import { evaluateAttempt, type SequenceResult } from "../services/sequenceEngine.ts";
import { createToken } from "../services/tokenStore.ts";
import { sequenceAttempts } from "../observability.ts";
import { IGNORED_NOISE_PATHS, SUCCESS_PATH } from "../paths.ts";
import { clientIp } from "./clientIp.ts";

/**
 * Metric label for a result. PROGRESSED and NO_MATCH share the same one:
 * a counter dedicated to successful steps would tell anyone able to read
 * /metrics that a tested segment is right, despite the identical 404.
 */
const METRIC_RESULT: Record<SequenceResult, string> = {
  COMPLETED: "completed",
  PROGRESSED: "not_completed",
  NO_MATCH: "not_completed",
};

/**
 * This middleware does NOT answer the request itself on progress or
 * failure: in both cases it calls `next()` so the request falls through
 * to the silent catch-all (uniform 404).
 *
 * The ONLY case where it answers directly is sequence completion: the
 * one moment a different behaviour is functionally required (the user
 * must be redirected to the success page).
 *
 * Every HTTP method is passed as is to the sequence engine (see
 * sequenceEngine.ts): IT decides that a POST (or any method other than
 * GET) is a wrong attempt, just like a wrong path. This middleware does
 * no method filtering upstream, precisely so the reset is never
 * bypassed.
 *
 * Only exception: paths requested automatically by browsers (favicon,
 * iOS icons, robots.txt, see paths.ts) are ignored BEFORE reaching the
 * engine: no progress, no reset. They are fixed, public paths of no use
 * to an attacker; ignoring them prevents a side request from the
 * browser, sent from the same IP in parallel, from breaking a sequence
 * typed by hand.
 *
 * On COMPLETED, a single-use anti-replay token is generated (see
 * tokenStore.ts) and attached to the redirect. The /success route (see
 * routes/successRoute.ts) is solely responsible for validating it.
 */
export function sequenceMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (IGNORED_NOISE_PATHS.has(req.path)) {
    sequenceAttempts.inc({ result: "ignored" });
    res.locals["sequenceResult"] = "IGNORED";
    next();
    return;
  }

  const ip = clientIp(res);
  const result = evaluateAttempt(ip, req.method, req.path);
  sequenceAttempts.inc({ result: METRIC_RESULT[result] });
  res.locals["sequenceResult"] = result;

  if (result === "COMPLETED") {
    const token = createToken(ip);
    res.redirect(302, `${SUCCESS_PATH}?token=${token}`);
    return;
  }

  // PROGRESSED or NO_MATCH: strictly the same outcome, on purpose.
  next();
}
