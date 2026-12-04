import { randomBytes } from "crypto";
import { config } from "../config.ts";
import { DEFAULT_TRUST_DURATION, notifyHipe, type TrustDuration } from "./hipeApi.ts";
import { bridgeFortigateWhitelist } from "./fortigateApi.ts";
import { logger, registerGauge, trustGranted } from "../observability.ts";

interface PendingDecision {
  ip: string;
  resolved: boolean;
  timer: NodeJS.Timeout;
}

/**
 * Pending decisions, in memory (same approach as the rest of the
 * application state: single instance, no external persistence needed).
 */
const decisionsById = new Map<string, PendingDecision>();

registerGauge(
  "g8keeper_pending_decisions",
  "Pending trust duration choices (success page shown, not resolved yet)",
  () => decisionsById.size,
);

/**
 * Creates a pending decision for an IP (called right after the
 * anti-replay token is validated, when the success page is shown).
 *
 * IMMEDIATELY schedules a server-side `setTimeout`: if the user does not
 * answer within `config.decisionTimeoutMs`, the default duration
 * (`DEFAULT_TRUST_DURATION`) is applied automatically.
 *
 * Important: this timer does not depend on any ongoing HTTP request. It
 * fires even if the client closed the tab or lost its connection: granted
 * access must not depend on the browser.
 */
export function createPendingDecision(ip: string): string {
  const decisionId = randomBytes(24).toString("hex");

  const timer = setTimeout(() => {
    const entry = decisionsById.get(decisionId);
    if (!entry || entry.resolved) {
      return;
    }
    entry.resolved = true;
    const duration = DEFAULT_TRUST_DURATION;
    trustGranted.inc({ duration, mode: "timeout" });
    logger.info({ event: "trust_granted", ip, duration, mode: "timeout" }, "IP allowed (default duration)");
    void notifyHipe(ip, duration);
    bridgeFortigateWhitelist(ip);
    decisionsById.delete(decisionId);
  }, config.decisionTimeoutMs);

  decisionsById.set(decisionId, { ip, resolved: false, timer });
  return decisionId;
}

/**
 * Resolves a pending decision with the user's explicit choice. Cancels
 * the automatic timer.
 *
 * Returns `false` if the id is unknown, already resolved (double click,
 * replayed request), or bound to another IP.
 */
export function resolvePendingDecision(decisionId: string, ip: string, duration: TrustDuration): boolean {
  const entry = decisionsById.get(decisionId);
  if (!entry || entry.resolved || entry.ip !== ip) {
    return false;
  }

  entry.resolved = true;
  clearTimeout(entry.timer);
  trustGranted.inc({ duration, mode: "choice" });
  logger.info({ event: "trust_granted", ip, duration, mode: "choice" }, "IP allowed");
  void notifyHipe(ip, duration);
  bridgeFortigateWhitelist(ip);
  decisionsById.delete(decisionId);
  return true;
}
