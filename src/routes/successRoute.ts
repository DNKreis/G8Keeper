import { randomBytes } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { consumeToken } from "../services/tokenStore.ts";
import { createPendingDecision } from "../services/decisionStore.ts";
import { renderSuccessPage } from "../views/successPage.ts";
import { logger, tokenConsumptions } from "../observability.ts";
import { clientIp } from "../middlewares/clientIp.ts";
import { SUCCESS_PATH } from "../paths.ts";

/**
 * Handles GET /success.
 *
 * The invisibility principle applies HERE TOO: a missing, invalid,
 * expired, already consumed token, or one bound to another IP, must
 * never produce a response that differs from a random URL. The route
 * only answers when `consumeToken` returns `true`; in every other case
 * it calls `next()` and the request falls through to the silent
 * catch-all, exactly like any other invalid attempt.
 */
export function successRoute(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== "GET" || req.path !== SUCCESS_PATH) {
    next();
    return;
  }

  const token = req.query["token"];
  const ip = clientIp(res);

  if (typeof token !== "string") {
    next();
    return;
  }

  const isValid = consumeToken(token, ip);
  tokenConsumptions.inc({ result: isValid ? "valid" : "invalid" });
  if (!isValid) {
    next();
    return;
  }
  logger.info({ event: "sequence_completed", ip }, "sequence completed, success page served");

  const decisionId = createPendingDecision(ip);
  // The page carries the decision id: no caching, no Referer, and no
  // display inside another site's frame. Its inline style and script only
  // run with this response's nonce; it can only talk back to this origin.
  const nonce = randomBytes(16).toString("base64");
  res
    .status(200)
    .set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": [
        "default-src 'none'",
        `script-src 'nonce-${nonce}'`,
        `style-src 'nonce-${nonce}'`,
        "connect-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join("; "),
    })
    .type("html")
    .send(renderSuccessPage(decisionId, ip, nonce));
}
