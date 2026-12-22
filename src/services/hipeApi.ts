import { config } from "../config.ts";
import { normalizeIp, sameAddress } from "./ipUtils.ts";
import { hipeDuration, hipeRequests, logger } from "../observability.ts";

export type TrustDuration = "1h" | "6h" | "24h";

export const ALLOWED_DURATIONS: readonly TrustDuration[] = ["1h", "6h", "24h"];

/** Duration applied when the user does not choose in time (see decisionStore.ts). */
export const DEFAULT_TRUST_DURATION: TrustDuration = "1h";

/** Labels shown on the success page. */
export const DURATION_LABELS: Record<TrustDuration, string> = {
  "1h": "1 hour",
  "6h": "6 hours",
  "24h": "24 hours",
};

export function isValidTrustDuration(value: unknown): value is TrustDuration {
  return typeof value === "string" && (ALLOWED_DURATIONS as readonly string[]).includes(value);
}

const DURATION_MS: Record<TrustDuration, number> = {
  "1h": 60 * 60 * 1000,
  "6h": 6 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
};

/** `source` of the entries G8Keeper creates (see `notifyHipe`). */
const G8KEEPER_SOURCE = "script";

/** HiPe 2 answers 409 + `code: "ip.duplicate"` when the address already exists (in any list). */
function isDuplicateError(responseText: string): boolean {
  try {
    return (JSON.parse(responseText) as { code?: unknown }).code === "ip.duplicate";
  } catch {
    return false;
  }
}

interface HipeEntry {
  _id: string;
  /** Address with its prefix, e.g. "203.0.113.4/32" (`value` only exists in the creation request). */
  cidr: string;
  list: string;
  source: string;
  active: boolean;
  prefixLength: number;
  version: 4 | 6;
  expiresAt: string | null;
}

function authHeaders(): Record<string, string> {
  return {
    accept: "application/json",
    "x-api-key": config.hipeApiKey,
    "Content-Type": "application/json",
  };
}

/**
 * An IP HiPe already knows: someone already on the allow list who plays
 * the sequence again must get their access extended, not ignored.
 *
 * Only an entry G8Keeper could have created itself is touched: exactly
 * this IP (same address, /32 or /128, not a network containing it nor a
 * neighbour the search also returned), on the allow list, active,
 * temporary (never a permanent entry) and with G8Keeper's `source`. And
 * never to shorten it. In every other case the entry is left as is and
 * the case is logged.
 *
 * Needs the `ips:read` right on top of `ips:write` on the HiPe token.
 */
async function extendExistingEntry(ip: string, expiresAt: string, duration: TrustDuration): Promise<void> {
  const base = config.hipeApiUrl.replace(/\/+$/, "");
  const log = { event: "hipe_extend", ip, duration };

  try {
    const search = await fetch(`${base}?search=${encodeURIComponent(ip)}&limit=50`, {
      method: "GET",
      headers: authHeaders(),
    });
    if (!search.ok) {
      hipeRequests.inc({ outcome: "http_error" });
      logger.error({ ...log, status: search.status }, "Cannot look up the existing HiPe entry");
      return;
    }

    const payload = (await search.json()) as { data?: HipeEntry[] };
    // The search may return other entries (networks covering the IP, or
    // addresses that merely contain it as text): only the exact entry is kept.
    const entry = (payload.data ?? []).find(
      (e) => e.prefixLength === (e.version === 4 ? 32 : 128) && sameAddress(e.cidr, ip),
    );

    if (!entry) {
      hipeRequests.inc({ outcome: "duplicate_kept" });
      logger.warn(log, "No HiPe entry for exactly this IP (covered by a network?): nothing to extend");
      return;
    }
    if (entry.list !== "whitelist" || !entry.active || entry.source !== G8KEEPER_SOURCE || entry.expiresAt === null) {
      hipeRequests.inc({ outcome: "duplicate_kept" });
      logger.warn(
        { ...log, list: entry.list, active: entry.active, source: entry.source, permanent: entry.expiresAt === null },
        "Existing HiPe entry cannot be extended, left as is",
      );
      return;
    }
    if (Date.parse(entry.expiresAt) >= Date.parse(expiresAt)) {
      hipeRequests.inc({ outcome: "duplicate_kept" });
      logger.info({ ...log, currentExpiresAt: entry.expiresAt }, "HiPe entry already valid for longer");
      return;
    }

    const update = await fetch(`${base}/${encodeURIComponent(entry._id)}`, {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({ expiresAt }),
    });
    if (!update.ok) {
      hipeRequests.inc({ outcome: "http_error" });
      logger.error({ ...log, status: update.status }, "HiPe refused to extend the entry");
      return;
    }

    hipeRequests.inc({ outcome: "extended" });
    logger.info({ ...log, expiresAt }, "Existing HiPe entry extended");
  } catch (error) {
    hipeRequests.inc({ outcome: "network_error" });
    logger.error({ ...log, err: error }, "Network error while extending the HiPe entry");
  }
}

/**
 * Registers the validated IP with HiPe, with the chosen (or
 * default) trust duration.
 *
 * Network and HTTP errors are caught and logged (server side only): a
 * failure of this call must never crash the application nor be sent back
 * to the client — at this point the user already has their success page,
 * the call runs in the background.
 */
export async function notifyHipe(ip: string, duration: TrustDuration): Promise<void> {
  const normalizedIp = normalizeIp(ip);
  const expiresAt = new Date(Date.now() + DURATION_MS[duration]).toISOString();

  const body = {
    value: normalizedIp,
    list: "whitelist",
    source: G8KEEPER_SOURCE,
    categories: ["other"],
    notes: "Validated through the G8Keeper sequence",
    expiresAt,
  };

  const endTimer = hipeDuration.startTimer();
  try {
    const response = await fetch(config.hipeApiUrl, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(body),
    });

    endTimer();
    if (!response.ok) {
      const responseText = await response.text();
      if (response.status === 409 && isDuplicateError(responseText)) {
        await extendExistingEntry(normalizedIp, expiresAt, duration);
        return;
      }
      hipeRequests.inc({ outcome: "http_error" });
      logger.error(
        {
          event: "hipe_register_failed",
          ip: normalizedIp,
          duration,
          status: response.status,
          response: responseText.slice(0, 300),
        },
        "Failed to register the IP with HiPe",
      );
      return;
    }

    hipeRequests.inc({ outcome: "ok" });
    logger.info({ event: "hipe_registered", ip: normalizedIp, duration, expiresAt }, "IP registered with HiPe");
  } catch (error) {
    endTimer();
    hipeRequests.inc({ outcome: "network_error" });
    logger.error(
      { event: "hipe_register_failed", ip: normalizedIp, duration, err: error },
      "Network error while registering the IP with HiPe",
    );
  }
}
