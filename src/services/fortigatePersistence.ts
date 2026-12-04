import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname } from "path";
import { config } from "../config.ts";
import { logger } from "../observability.ts";

export interface PendingRemoval {
  id: string;
  ip: string;
  /** Timestamp (ms epoch) at which the removal must run. */
  removeAt: number;
}

/**
 * Minimal persistence, deliberately limited to what is strictly needed:
 * only pending Fortigate removals are written to disk (see
 * fortigateApi.ts). The rest of the application state (sequences,
 * tokens, decisions) stays purely in memory and does not survive a
 * restart: accepted as is, the user simply plays the sequence again.
 *
 * Here, however, losing the information would leave an IP allowed on the
 * Fortigate firewall forever if the container restarted during the
 * bridge window — hence this JSON file, reloaded at startup (see
 * replayPendingFortigateRemovals in fortigateApi.ts).
 *
 * A plain JSON file is enough: the volume is tiny (one entry per ongoing
 * bridge, a few minutes each) and a real database would be overkill.
 * Reads and writes are synchronous: they only block the event loop for a
 * few milliseconds, on a path that is not latency-critical anyway
 * (unlike the sequence's HTTP routes).
 */

function isPendingRemoval(value: unknown): value is PendingRemoval {
  const v = value as Partial<PendingRemoval> | null;
  return typeof v?.id === "string" && typeof v.ip === "string" && typeof v.removeAt === "number";
}

function readAll(): PendingRemoval[] {
  try {
    const raw = readFileSync(config.fortigatePendingRemovalsPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isPendingRemoval) : [];
  } catch {
    // Missing file (first start) or corrupted file: start from an empty
    // list rather than crash the app at startup.
    return [];
  }
}

/**
 * A write failure (missing volume, permissions, full disk) is logged but
 * does not throw: it would happen in a timer or in the middle of a
 * request, and would bring the application down. The removal stays
 * scheduled in memory; only its replay after a restart is lost.
 */
function writeAll(entries: PendingRemoval[]): void {
  try {
    mkdirSync(dirname(config.fortigatePendingRemovalsPath), { recursive: true });
    writeFileSync(config.fortigatePendingRemovalsPath, JSON.stringify(entries), "utf8");
  } catch (err) {
    logger.error(
      { event: "fortigate_persistence_failed", path: config.fortigatePendingRemovalsPath, err },
      "Cannot write pending Fortigate removals",
    );
  }
}

export function listPendingRemovals(): PendingRemoval[] {
  return readAll();
}

export function addPendingRemoval(entry: PendingRemoval): void {
  const entries = readAll();
  entries.push(entry);
  writeAll(entries);
}

export function removePendingRemoval(id: string): void {
  const entries = readAll().filter((entry) => entry.id !== id);
  writeAll(entries);
}
