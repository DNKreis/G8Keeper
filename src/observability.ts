/**
 * Observability: structured JSON logs (pino) and Prometheus metrics.
 *
 * G8KEEPER-SPECIFIC SECURITY CONSTRAINT: SEQUENCE_PATHS segments and
 * /success tokens are secrets. Logs may be collected into a central store
 * (Loki, for instance) that others can read: never a sequence path nor a
 * query string in a log or a metric. See `describePath` below. Metrics
 * only have labels with bounded values (results, durations, commands),
 * never an IP or a URL.
 *
 * Metrics must not act as an oracle either: a counter that moved on a
 * successful step but not on an error would let anyone guess the segments
 * one by one, despite the identical 404. Hence a single result for
 * "successful step" and "error" (see `sequenceAttempts`).
 */
import pino from "pino";
import client from "prom-client";
import type { Request, Response } from "express";
import { config } from "./config.ts";

export const logger = pino({
  level: config.logLevel,
  base: { service: "g8keeper" },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level: (label) => ({ level: label }),
  },
  redact: {
    paths: [
      "req.headers.authorization",
      'req.headers["x-api-key"]',
      "req.headers.cookie",
      "*.apiKey",
      "*.token",
    ],
    censor: "<redacted>",
  },
});

/**
 * How a path appears in logs: a secret sequence segment (at any position,
 * so also out of order) becomes "<step>"; a path close to a segment
 * becomes "<masked>"; everything else is kept (truncated), because
 * knowing what scanners probe is precisely the point. The query string is
 * never included (anti-replay token).
 *
 * "Close" covers what a legitimate user mistyping the sequence sends, and
 * would otherwise write almost the whole secret in clear: a different
 * case, percent-encoding, a trailing "/", a typo (up to
 * `MAX_TYPO_DISTANCE` edits), a segment inside a longer path, or a
 * truncated segment of at least `MIN_MASKED_FRAGMENT` characters.
 */
const SEQUENCE_SEGMENTS: ReadonlySet<string> = new Set(config.sequencePaths);
const SEGMENT_BODIES: readonly string[] = config.sequencePaths.map((segment) => segment.slice(1).toLowerCase());
const MAX_LOGGED_PATH = 200;
const MAX_TYPO_DISTANCE = 2;
const MIN_MASKED_FRAGMENT = 5;

/** Lowercase, percent-decoded, without the slashes around it. */
function pathBody(path: string): string {
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // Invalid encoding: compared as is.
  }
  return decoded.toLowerCase().replace(/^\/+|\/+$/g, "");
}

/** Levenshtein distance, or `max + 1` as soon as it is known to exceed `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) {
    return max + 1;
  }
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
      current.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > max) {
      return max + 1;
    }
    previous = current;
  }
  return previous[b.length]!;
}

function isCloseToSegment(path: string): boolean {
  const body = pathBody(path);
  return SEGMENT_BODIES.some(
    (segment) =>
      body.includes(segment) ||
      (body.length >= MIN_MASKED_FRAGMENT && segment.includes(body)) ||
      editDistance(body, segment, MAX_TYPO_DISTANCE) <= MAX_TYPO_DISTANCE,
  );
}

export function describePath(path: string): string {
  if (SEQUENCE_SEGMENTS.has(path)) {
    return "<step>";
  }
  if (isCloseToSegment(path)) {
    return "<masked>";
  }
  return path.length > MAX_LOGGED_PATH ? `${path.slice(0, MAX_LOGGED_PATH)}…` : path;
}

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

export const httpResponses = new client.Counter({
  name: "g8keeper_http_responses_total",
  help: "HTTP responses by status code (routing is deliberately opaque: no route label)",
  labelNames: ["status"] as const,
  registers: [registry],
});

export const sequenceAttempts = new client.Counter({
  name: "g8keeper_sequence_attempts_total",
  help: "Requests evaluated by the sequence engine (completed, ignored, not_completed: successful step and error combined)",
  labelNames: ["result"] as const,
  registers: [registry],
});

export const tokenConsumptions = new client.Counter({
  name: "g8keeper_token_consumptions_total",
  help: "Anti-replay tokens presented on /success (valid|invalid)",
  labelNames: ["result"] as const,
  registers: [registry],
});

export const trustGranted = new client.Counter({
  name: "g8keeper_trust_granted_total",
  help: "Public IPs allowed, by duration and mode (choice = user's choice, timeout = default duration)",
  labelNames: ["duration", "mode"] as const,
  registers: [registry],
});

export const hipeRequests = new client.Counter({
  name: "g8keeper_hipe_requests_total",
  help: "IP registrations with the HiPe API (ok|extended|duplicate_kept|http_error|network_error)",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

export const hipeDuration = new client.Histogram({
  name: "g8keeper_hipe_request_duration_seconds",
  help: "Duration of HiPe API calls",
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export const fortigateCommands = new client.Counter({
  name: "g8keeper_fortigate_commands_total",
  help: "Commands sent to the Fortigate dynamic object (command: add|remove; outcome: ok|http_error|network_error)",
  labelNames: ["command", "outcome"] as const,
  registers: [registry],
});

/**
 * Gauge computed at scrape time. Registered by the modules concerned
 * (avoids circular imports between this file and the services).
 */
export function registerGauge(name: string, help: string, read: () => number): void {
  new client.Gauge({
    name,
    help,
    registers: [registry],
    collect() {
      this.set(read());
    },
  });
}

/**
 * Serves /metrics on the healthcheck port (same identification as the
 * healthcheck: by the connection's local port, never by the application
 * port, so nothing is exposed on the main port). Any other request on
 * that port keeps the original response: an empty 200.
 */
export function serveHealthPort(req: Request, res: Response): void {
  if (req.method === "GET" && req.path === "/metrics") {
    registry
      .metrics()
      .then((body) => {
        res.status(200).type(registry.contentType).send(body);
      })
      .catch((err: unknown) => {
        logger.error({ event: "metrics_error", err }, "Failed to generate metrics");
        res.status(500).end();
      });
    return;
  }
  res.status(200).end();
}
