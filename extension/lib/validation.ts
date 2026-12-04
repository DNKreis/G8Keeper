import type { Instance } from "./types";

/** Server's default step timeout (SEQUENCE_STEP_TIMEOUT_SECONDS). */
export const SERVER_STEP_TIMEOUT_MS = 20_000;
export const MAX_DELAY_MS = 60_000;

export type InstanceField = "name" | "color" | "baseUrl" | "paths" | "delayMs" | "probeUrl";

export interface ValidationResult {
  errors: Partial<Record<InstanceField, string>>;
  warnings: string[];
}

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** `https://gate.example.com/` → `https://gate.example.com`; `null` if it is not a bare origin. */
export function normalizeBaseUrl(value: string): string | null {
  const url = parseHttpUrl(value.trim());
  if (!url || url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
  return url.origin;
}

/** Splits the input (one line or comma per segment), like SEQUENCE_PATHS on the server. */
export function parsePaths(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** G8Keeper paths refused as segments (see the server's `src/paths.ts`). */
export const RESERVED_PATHS = new Set([
  "/success",
  "/choose-duration",
  "/favicon.ico",
  "/robots.txt",
  "/apple-touch-icon.png",
  "/apple-touch-icon-precomposed.png",
]);

/** Minimum segment length, "/" excluded (the server's `MIN_SEGMENT_LENGTH`). */
export const MIN_SEGMENT_LENGTH = 8;

/** Characters allowed after the "/" (the server's `SEGMENT_PATTERN`). */
export const SEGMENT_PATTERN = /^\/[A-Za-z0-9_-]+$/;

/** Same rules as the server's `parseSequencePaths` (`src/config.ts`). */
export function validatePaths(paths: string[]): string | null {
  if (paths.length < 3 || paths.length > 5) return `3 to 5 segments (${paths.length} entered).`;
  for (const p of paths) {
    if (!p.startsWith("/")) return `Each segment starts with "/": "${p}".`;
    if (p === "/" || p.startsWith("//") || /[?#\s]/.test(p)) return `Invalid segment: "${p}".`;
    if (RESERVED_PATHS.has(p)) return `Segment reserved by G8Keeper: "${p}".`;
    if (!SEGMENT_PATTERN.test(p)) return `Only letters, digits, "-" and "_" after "/": "${p}".`;
    if (p.length - 1 < MIN_SEGMENT_LENGTH) return `Segment too short (at least ${MIN_SEGMENT_LENGTH} characters after "/"): "${p}".`;
  }
  if (new Set(paths).size !== paths.length) return "Two identical segments.";
  return null;
}

export function validateInstance(instance: Instance, others: Instance[] = []): ValidationResult {
  const errors: ValidationResult["errors"] = {};
  const warnings: string[] = [];

  const name = instance.name.trim();
  if (!name) errors.name = "Name required.";
  else if (others.some((o) => o.id !== instance.id && o.name.trim().toLowerCase() === name.toLowerCase())) {
    errors.name = "Another instance already has this name.";
  }

  if (!/^#[0-9a-f]{6}$/i.test(instance.color)) errors.color = "Hexadecimal code expected, e.g. #1e90ff.";

  if (!normalizeBaseUrl(instance.baseUrl)) {
    errors.baseUrl = "http(s) origin without a path, e.g. https://gate.example.com";
  } else if (instance.baseUrl.startsWith("http:") && !isLocalHost(instance.baseUrl)) {
    warnings.push("G8Keeper over http: the sequence travels in clear on the network.");
  }

  const pathError = validatePaths(instance.paths);
  if (pathError) errors.paths = pathError;

  if (!Number.isInteger(instance.delayMs) || instance.delayMs < 0 || instance.delayMs > MAX_DELAY_MS) {
    errors.delayMs = `Integer between 0 and ${MAX_DELAY_MS} ms.`;
  } else if (instance.delayMs >= SERVER_STEP_TIMEOUT_MS * 0.75) {
    warnings.push(
      `A ${instance.delayMs} ms delay is close to or beyond the server's step timeout (${SERVER_STEP_TIMEOUT_MS / 1000} s by default): the sequence may expire.`,
    );
  }

  if (instance.probeUrl.trim() && !parseHttpUrl(instance.probeUrl.trim())) {
    errors.probeUrl = "Invalid http(s) URL.";
  }

  return { errors, warnings };
}

function isLocalHost(value: string): boolean {
  const host = new URL(value).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
}

/**
 * Host permission patterns of an instance: G8Keeper (to read where the
 * last redirect lands) and the probe (without permission, a browser may
 * block a request to a local network or ask for approval first). A pattern
 * has no port: `http://localhost/*` covers them all.
 */
export function originPatterns(instance: Instance): string[] {
  const urls = [instance.baseUrl, instance.probeUrl].map((u) => parseHttpUrl(u.trim())).filter((u) => u !== null);
  return [...new Set(urls.map((u) => `${u.protocol}//${u.hostname}/*`))];
}
