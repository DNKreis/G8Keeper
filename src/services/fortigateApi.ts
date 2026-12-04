import { randomBytes } from "crypto";
import { config } from "../config.ts";
import { normalizeIp } from "./ipUtils.ts";
import {
  addPendingRemoval,
  listPendingRemovals,
  removePendingRemoval,
} from "./fortigatePersistence.ts";
import { fortigateCommands, logger, registerGauge } from "../observability.ts";

registerGauge(
  "g8keeper_fortigate_pending_removals",
  "Pending IP removals from the Fortigate dynamic object (persisted on disk)",
  () => listPendingRemovals().length,
);

async function callFortigate(ip: string, command: "add" | "remove"): Promise<void> {
  const body = {
    commands: [
      {
        name: config.fortigateObjectName,
        command,
        entries: [ip],
      },
    ],
  };

  try {
    const response = await fetch(config.fortigateUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.fortigateApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const responseText = await response.text();
      fortigateCommands.inc({ command, outcome: "http_error" });
      logger.error(
        { event: "fortigate_command_failed", command, ip, status: response.status, response: responseText.slice(0, 300) },
        "Fortigate command failed",
      );
      return;
    }

    fortigateCommands.inc({ command, outcome: "ok" });
    logger.info({ event: "fortigate_command", command, ip }, "Fortigate command applied");
  } catch (error) {
    fortigateCommands.inc({ command, outcome: "network_error" });
    logger.error({ event: "fortigate_command_failed", command, ip, err: error }, "Fortigate network error");
  }
}

/**
 * Schedules the Fortigate removal of an IP at `removeAt` (ms epoch).
 * Used both for a new bridge (bridgeFortigateWhitelist) and to
 * reschedule, at startup, the removals that were pending before the
 * container stopped (replayPendingFortigateRemovals).
 *
 * A deadline already past (restart after the fact) triggers the removal
 * right away rather than ignoring it: `Math.max(..., 0)` avoids passing a
 * negative delay to `setTimeout`.
 *
 * Whether the Fortigate call succeeds or fails, the entry is removed
 * from the persistence file: like the rest of the app, a failed external
 * call is not retried automatically.
 */
function scheduleRemoval(id: string, ip: string, removeAt: number): void {
  const delayMs = Math.max(removeAt - Date.now(), 0);

  setTimeout(() => {
    void callFortigate(ip, "remove").finally(() => removePendingRemoval(id));
  }, delayMs);
}

/**
 * Temporarily adds an IP to the Fortigate dynamic object, then schedules
 * its removal after `config.fortigateBridgeDurationMs`.
 *
 * This bridge is deliberately INDEPENDENT of the HiPe API call (see
 * hipeApi.ts): both are triggered at the same time, but neither waits
 * for nor depends on the other's success. A Fortigate failure must not
 * prevent the HiPe registration, and vice versa.
 *
 * As with the decision timer (decisionStore.ts), the removal is a
 * server-side `setTimeout`: it happens even if the user left the page
 * long ago. Unlike the decision timer, this deadline is also persisted
 * on disk (see fortigatePersistence.ts): if the container restarts
 * during the bridge window, the removal is not lost, it is replayed on
 * the next start (see replayPendingFortigateRemovals).
 */
export function bridgeFortigateWhitelist(ip: string): void {
  const normalizedIp = normalizeIp(ip);

  void callFortigate(normalizedIp, "add");

  const id = randomBytes(8).toString("hex");
  const removeAt = Date.now() + config.fortigateBridgeDurationMs;
  addPendingRemoval({ id, ip: normalizedIp, removeAt });
  scheduleRemoval(id, normalizedIp, removeAt);
}

/**
 * To call once, at application startup (see index.ts): reschedules every
 * Fortigate removal that was pending before the container stopped.
 */
export function replayPendingFortigateRemovals(): void {
  for (const entry of listPendingRemovals()) {
    scheduleRemoval(entry.id, entry.ip, entry.removeAt);
  }
}
