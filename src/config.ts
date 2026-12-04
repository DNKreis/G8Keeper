/**
 * Centralised application configuration.
 *
 * Everything is read from process.env here, once, with safe defaults
 * where reasonable. The rest of the code must NEVER read process.env
 * directly: that avoids surprises and keeps the documentation of the
 * available environment variables in one place.
 *
 * Any invalid value stops the startup with an explicit message: this
 * configuration carries the app's security, so a mistyped setting must
 * never turn into silently weakened protection (e.g. an unreadable
 * delay that would disable every expiry).
 */
import { CHOOSE_DURATION_PATH, IGNORED_NOISE_PATHS, SUCCESS_PATH } from "./paths.ts";

/** Value left by `.env.example` for API keys: never a real key. */
const PLACEHOLDER_SECRET = "change-me";

/**
 * Minimum segment length, "/" excluded. The app does not limit the
 * number of attempts (a visible limit, as a 429, would give it away):
 * its protection against brute force is to give no hint at all, which
 * forces guessing every segment at once. The segments still must not be
 * too short: 3 random base64url segments of 8 characters already make
 * 144 bits to guess.
 */
export const MIN_SEGMENT_LENGTH = 8;

/**
 * Characters allowed in a segment after the "/": the base64url alphabet.
 * The request path is compared as is, without decoding or normalisation:
 * any other character (".", "/", "%", accents...) may be encoded,
 * normalised or rewritten by a browser or the proxy, and the segment would
 * then never match.
 */
export const SEGMENT_PATTERN = /^\/[A-Za-z0-9_-]+$/;

/** Default of SEQUENCE_STEP_TIMEOUT_SECONDS (also assumed by the extension). */
export const DEFAULT_STEP_TIMEOUT_SECONDS = 20;

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
type LogLevel = (typeof LOG_LEVELS)[number];

function readEnv(name: string): string | undefined {
  const value = process.env[name];
  return value !== undefined && value.trim() !== "" ? value.trim() : undefined;
}

/**
 * For required variables without a reasonable default (e.g. an external
 * API's URL or key): fail immediately at startup when missing, rather
 * than degrade silently later.
 */
function requireEnv(name: string): string {
  const value = readEnv(name);
  if (value === undefined) {
    throw new Error(`The ${name} environment variable is required and is not set.`);
  }
  return value;
}

/** API key: required, and never the `.env.example` placeholder. */
function requireSecret(name: string): string {
  const value = requireEnv(name);
  if (value === PLACEHOLDER_SECRET) {
    throw new Error(`${name} still holds the placeholder value "${PLACEHOLDER_SECRET}".`);
  }
  return value;
}

/** Required http(s) URL. */
function requireUrl(name: string): string {
  const value = requireEnv(name);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is not a valid URL.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${name} must be an http(s) URL.`);
  }
  return value;
}

/**
 * Decimal integer between `min` and `max`, or `defaultValue` when the
 * variable is not set. Strict: "20s", "2O" or "twenty" are rejected
 * (parseInt would read them as 20, 2 and NaN).
 */
function integerEnv(name: string, defaultValue: number, min: number, max: number): number {
  const raw = readEnv(name);
  if (raw === undefined) {
    return defaultValue;
  }
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}, got "${raw}".`);
  }
  return value;
}

/** Duration in seconds (at least 1), returned in milliseconds. */
function secondsEnv(name: string, defaultSeconds: number, maxSeconds: number): number {
  return integerEnv(name, defaultSeconds, 1, maxSeconds) * 1000;
}

function logLevelEnv(): LogLevel {
  const raw = readEnv("LOG_LEVEL") ?? "info";
  if (!(LOG_LEVELS as readonly string[]).includes(raw)) {
    throw new Error(`LOG_LEVEL must be one of ${LOG_LEVELS.join(", ")}, got "${raw}".`);
  }
  return raw as LogLevel;
}

/**
 * Parses SEQUENCE_PATHS: a comma-separated list of URL segments, e.g.
 * "/kx9f2a8Lq,/pl0zq1bWe,/az9v3mcRt".
 *
 * A segment is compared as is with the request path (without query
 * string), so anything that could never match ("?", "#", spaces, leading
 * "//"), that a browser or proxy could rewrite (see `SEGMENT_PATTERN`) or
 * that conflicts with an application path (success page, browser noise)
 * is rejected.
 */
function parseSequencePaths(rawValue: string): string[] {
  const segments = rawValue
    .split(",")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);

  if (segments.length < 3 || segments.length > 5) {
    throw new Error(`SEQUENCE_PATHS must contain 3 to 5 segments, found ${segments.length}.`);
  }

  // Messages give the segment's position, never its value: they end up in
  // the container logs, and the segment is a secret.
  const reserved = new Set([SUCCESS_PATH, CHOOSE_DURATION_PATH, ...IGNORED_NOISE_PATHS]);
  segments.forEach((segment, index) => {
    const position = `SEQUENCE_PATHS segment #${index + 1}`;
    if (!segment.startsWith("/")) {
      throw new Error(`${position}: must start with "/".`);
    }
    if (segment === "/" || segment.startsWith("//") || /[?#\s]/.test(segment)) {
      throw new Error(`${position} is invalid: it can never match ("?", "#", space, "//" or "/" alone).`);
    }
    if (reserved.has(segment)) {
      throw new Error(`${position} is reserved by the application (${segment}).`);
    }
    if (!SEGMENT_PATTERN.test(segment)) {
      throw new Error(`${position}: only letters, digits, "-" and "_" are allowed after "/".`);
    }
    if (segment.length - 1 < MIN_SEGMENT_LENGTH) {
      throw new Error(`${position} is too short: at least ${MIN_SEGMENT_LENGTH} characters after "/".`);
    }
  });

  if (new Set(segments).size !== segments.length) {
    throw new Error("SEQUENCE_PATHS contains the same segment twice.");
  }

  return segments;
}

const port = integerEnv("PORT", 3000, 1, 65535);
const healthcheckPort = integerEnv("HEALTHCHECK_PORT", 31547, 1, 65535);
if (port === healthcheckPort) {
  // The healthcheck port is recognised by its number (see app.ts): if it
  // were the main port, all traffic would get 200 and /metrics.
  throw new Error("PORT and HEALTHCHECK_PORT must be different.");
}

export const config = {
  /** The container's internal listening port (Traefik routes to it). */
  port,

  /**
   * Port dedicated to the healthcheck and /metrics, deliberately distinct
   * from `port`. It must never be reachable from outside.
   */
  healthcheckPort,

  /** JSON log level (pino). */
  logLevel: logLevelEnv(),

  /**
   * Number of proxy "hops" to trust for X-Forwarded-For. With Traefik
   * right in front of the app (a single reverse proxy), the correct value
   * is 1. Too large a value lets the client choose the IP the app sees.
   */
  trustProxyHops: integerEnv("TRUST_PROXY_HOPS", 1, 0, 10),

  /** The secret sequence's URL segments, in the expected order. */
  sequencePaths: parseSequencePaths(requireEnv("SEQUENCE_PATHS")),

  /**
   * Maximum delay (ms) allowed between two consecutive steps of the
   * sequence. Past it, the progress expires and the user must start again
   * from the first segment.
   */
  sequenceStepTimeoutMs: secondsEnv("SEQUENCE_STEP_TIMEOUT_SECONDS", DEFAULT_STEP_TIMEOUT_SECONDS, 3600),

  /**
   * Lifetime (ms) of the success page's anti-replay token. Deliberately
   * short: the time of an HTTP redirect plus a page load, no more.
   */
  successTokenTtlMs: secondsEnv("TOKEN_TTL_SECONDS", 60, 3600),

  /**
   * Time (ms) given to the user, once on the success page, to choose a
   * trust duration. Past it, the default duration (1 hour) is applied
   * automatically. Independent of `successTokenTtlMs`: the anti-replay
   * token only gave access to the page, the decision has its own
   * lifecycle.
   */
  decisionTimeoutMs: secondsEnv("DECISION_TIMEOUT_SECONDS", 120, 3600),

  /** Full URL of the HiPe API endpoint (e.g. https://.../api/v1/ips). */
  hipeApiUrl: requireUrl("HIPE_API_URL"),

  /** API key (x-api-key header) for the HiPe API. */
  hipeApiKey: requireSecret("HIPE_API_KEY"),

  /** Full URL of the Fortigate endpoint (external-resource/dynamic). */
  fortigateUrl: requireUrl("FORTIGATE_URL"),

  /** API key (Bearer token) for the Fortigate API. */
  fortigateApiKey: requireSecret("FORTIGATE_API_KEY"),

  /**
   * Name of the Fortigate dynamic object (external resource) the IP is
   * added to during the bridge. Specific to each firewall.
   */
  fortigateObjectName: requireEnv("FORTIGATE_OBJECT_NAME"),

  /**
   * Delay (ms) before the IP is removed from the Fortigate dynamic
   * object. This bridge only covers the replication lag between the write
   * to the HiPe database and the firewall picking it up — independent of
   * the trust duration chosen by the user.
   */
  fortigateBridgeDurationMs: secondsEnv("FORTIGATE_BRIDGE_DURATION_SECONDS", 300, 86_400),

  /**
   * Path of the JSON file where pending Fortigate removals are persisted
   * (see services/fortigatePersistence.ts). Must point to a volume that
   * survives a container restart, otherwise the persistence is pointless.
   */
  fortigatePendingRemovalsPath:
    readEnv("FORTIGATE_PENDING_REMOVALS_PATH") ?? "data/fortigate-pending-removals.json",
} as const;
