import type { Instance, ProbeState } from "./types";

/**
 * The G8Keeper protocol from the client's side:
 *
 * - each segment is requested with `GET`, in order, from the same IP;
 * - the server answers the same 404 to a successful step and to an error:
 *   there is no telling where a sequence failed, only the end counts;
 * - the last step redirects (302) to `/success?token=…`, a page served
 *   only once, which carries the pending duration decision in
 *   `<script type="application/json" id="g8keeper-decision">`.
 *
 * Every request goes out without cache (a GET served from the cache would
 * never reach the server and would break the sequence) and without
 * cookies.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface Decision {
  decisionId: string;
  durations: string[];
  timeoutSeconds: number;
}

export type KnockResult = { ok: true; decision: Decision | null } | { ok: false; message: string };

export interface KnockOptions {
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  onStep?: (step: number, total: number) => void | Promise<void>;
  requestTimeoutMs?: number;
  /** Aborted: no further segment is requested. */
  signal?: AbortSignal;
}

const sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function fetchWithTimeout(fetchFn: FetchLike, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function describeError(error: unknown): string {
  if (error instanceof DOMException && error.name === "AbortError") return "response timed out";
  return "server unreachable";
}

/** Reads the decision from the success page; `null` if missing or malformed (older server). */
export function parseDecision(html: string): Decision | null {
  const match = /<script type="application\/json" id="g8keeper-decision">([^<]*)<\/script>/.exec(html);
  if (!match?.[1]) return null;
  try {
    const value = JSON.parse(match[1]) as Partial<Decision>;
    if (
      typeof value.decisionId === "string" &&
      Array.isArray(value.durations) &&
      value.durations.every((d) => typeof d === "string") &&
      typeof value.timeoutSeconds === "number"
    ) {
      return { decisionId: value.decisionId, durations: value.durations, timeoutSeconds: value.timeoutSeconds };
    }
  } catch {
    // unreadable content: treated as missing
  }
  return null;
}

export async function runKnock(instance: Instance, options: KnockOptions = {}): Promise<KnockResult> {
  const fetchFn = options.fetch ?? fetch;
  const sleep = options.sleep ?? sleepFor;
  const timeoutMs = options.requestTimeoutMs ?? 10_000;
  const total = instance.paths.length;
  const init: RequestInit = { method: "GET", cache: "no-store", credentials: "omit", redirect: "follow" };

  let last: Response | undefined;
  for (const [index, path] of instance.paths.entries()) {
    if (index > 0 && instance.delayMs > 0) await sleep(instance.delayMs);
    if (options.signal?.aborted) return { ok: false, message: "Sequence cancelled." };
    await options.onStep?.(index + 1, total);
    try {
      last = await fetchWithTimeout(fetchFn, instance.baseUrl + path, init, timeoutMs);
    } catch (error) {
      return { ok: false, message: `Step ${index + 1}/${total}: ${describeError(error)}.` };
    }
  }

  const finalPath = last?.url ? new URL(last.url).pathname : "";
  if (!last?.ok || finalPath !== "/success") {
    return {
      ok: false,
      message: `Sequence refused (response ${last?.status ?? "?"}): wrong segments, order or delay, IP changed along the way, or sequence already used.`,
    };
  }
  return { ok: true, decision: parseDecision(await last.text()) };
}

/** Sends the duration choice; `false` if the server no longer knows it (expired, already chosen). */
export async function chooseDuration(baseUrl: string, decisionId: string, duration: string, fetchFn: FetchLike = fetch): Promise<boolean> {
  const res = await fetchWithTimeout(
    fetchFn,
    `${baseUrl}/choose-duration`,
    {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decisionId, duration }),
    },
    10_000,
  );
  return res.ok;
}

/**
 * Probes the protected resource. Any HTTP response at all (including a
 * 4xx/5xx error) proves the filtering lets traffic through: `up`. A
 * timeout or a refused connection: `down`. `no-cors` request: only the
 * arrival of a response counts, its (opaque) content is never read.
 */
export async function probe(url: string, timeoutMs: number, fetchFn: FetchLike = fetch): Promise<ProbeState> {
  const at = Date.now();
  try {
    await fetchWithTimeout(fetchFn, url, { method: "GET", mode: "no-cors", cache: "no-store", credentials: "omit" }, timeoutMs);
    return { status: "up", at };
  } catch (error) {
    return { status: "down", at, detail: describeError(error) };
  }
}
