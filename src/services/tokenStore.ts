import { randomBytes } from "crypto";
import { config } from "../config.ts";

interface TokenEntry {
  ip: string;
  expiresAt: number;
}

/**
 * Tokens in memory, like the rest of the application state (see
 * sequenceEngine.ts for the same reasoning: no external persistence
 * needed for this use).
 */
const tokensById = new Map<string, TokenEntry>();

/**
 * Generates an opaque single-use token for an IP and stores it with its
 * expiry date.
 *
 * Opaque format (no JWT): neither a signature verifiable by a third
 * party nor structured claims are needed — just an unpredictable
 * identifier tied to server-side state. Simpler, and just as safe in
 * this single-instance context.
 */
export function createToken(ip: string, now: number = Date.now()): string {
  purgeExpired(now);
  const token = randomBytes(24).toString("hex");
  tokensById.set(token, {
    ip,
    expiresAt: now + config.successTokenTtlMs,
  });
  return token;
}

/**
 * Tries to consume a token. Returns `true` ONLY if:
 * - the token exists,
 * - it has not been consumed yet,
 * - it has not expired,
 * - the request comes from the same IP that obtained it.
 *
 * If and only if all of these hold, the token is deleted right away: a
 * second call with the same token, even within the same second, fails. A
 * token presented from another IP stays valid for the right one (the
 * link may have been intercepted, not consumed). Expired tokens are
 * purged on every creation.
 */
export function consumeToken(token: string, ip: string, now: number = Date.now()): boolean {
  const entry = tokensById.get(token);

  if (!entry || now > entry.expiresAt || entry.ip !== ip) {
    return false;
  }

  tokensById.delete(token);
  return true;
}

function purgeExpired(now: number): void {
  for (const [token, entry] of tokensById) {
    if (now > entry.expiresAt) {
      tokensById.delete(token);
    }
  }
}
