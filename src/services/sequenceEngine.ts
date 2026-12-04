import { config } from "../config.ts";

interface SequenceState {
  /** Index of the next expected step (at least 1: no state means 0). */
  step: number;
  /** Timestamp (ms epoch) of the last successfully validated step. */
  lastActionAt: number;
}

export type SequenceResult = "PROGRESSED" | "COMPLETED" | "NO_MATCH";

/**
 * Per-source-IP progress state, in memory.
 *
 * No external persistence (Redis, file...): accepted as is, a container
 * restart loses sequences in progress, which is fine for this use (a
 * single instance).
 *
 * Only IPs in the middle of a sequence (at least one validated step) are
 * stored: an IP that only sends invalid requests leaves nothing behind.
 * Otherwise every source address would add an entry that is never
 * removed, and an attacker with an IPv6 prefix could grow memory without
 * limit. Expired progress is also swept (see `sweepExpired`): someone who
 * knows only the first segment cannot fill memory from many addresses
 * either.
 *
 * Deliberately without a size metric: it would go up as soon as a first
 * segment is right, which would turn it into an oracle.
 */
const statesByIp = new Map<string, SequenceState>();

let lastSweepAt = 0;

/**
 * Removes expired progress, at most once per step timeout: an entry lives
 * at most about twice that delay. Run lazily on each attempt rather than
 * on a timer, so that nothing runs while the app is idle.
 */
function sweepExpired(now: number): void {
  if (Math.abs(now - lastSweepAt) < config.sequenceStepTimeoutMs) {
    return;
  }
  lastSweepAt = now;
  for (const [ip, state] of statesByIp) {
    if (now - state.lastActionAt > config.sequenceStepTimeoutMs) {
      statesByIp.delete(ip);
    }
  }
}

/**
 * Evaluates a request attempt for a given IP.
 *
 * Rules (in this order):
 * 1. If the current progress has expired (more than
 *    `sequenceStepTimeoutMs` since the last validated step), it is reset
 *    to zero.
 * 2. If the requested path matches the currently expected step:
 *    - it was the last step → sequence COMPLETED, the state is cleared
 *      (a finished sequence cannot be "replayed").
 *    - otherwise → move one step forward (PROGRESSED).
 * 3. Otherwise → NO_MATCH, and the progress is FULLY RESET (back to step
 *    0). This is deliberate and important: a wrong attempt, even after
 *    several validated steps, loses everything. Without this rule, an
 *    observer who already knew the first segments could test the last
 *    segment endlessly, at any time, without ever replaying the start —
 *    the sequence would lose much of its security value.
 *
 *    This rule makes special handling of the first segment unnecessary:
 *    since any error goes back to step 0, replaying the first segment
 *    after an error naturally works (it becomes the expected step).
 *
 * Important: PROGRESSED and NO_MATCH must get exactly the same HTTP
 * response on the caller side (see routes), and be counted together in
 * the metrics (see sequenceMiddleware.ts): that is what makes the app
 * "invisible", preventing an outside observer from inferring that a
 * segment is valid just because the response differs.
 *
 * The `method` parameter is part of the matching criteria: only a `GET`
 * on the right path counts as a valid step. A `POST` (or any other
 * method), even on the right path, is treated like any wrong attempt:
 * NO_MATCH, hence a reset. This check is done HERE (in the engine)
 * rather than upstream in the middleware, precisely so the reset applies
 * in every case.
 */
export function evaluateAttempt(
  ip: string,
  method: string,
  path: string,
  now: number = Date.now(),
): SequenceResult {
  sweepExpired(now);

  // 1. Expiry of the current progress.
  const current = statesByIp.get(ip);
  let step = current?.step ?? 0;
  if (current && now - current.lastActionAt > config.sequenceStepTimeoutMs) {
    step = 0;
  }

  // 2. Comparison with the expected step (method AND path).
  const expectedSegment = config.sequencePaths[step];
  if (method !== "GET" || path !== expectedSegment) {
    // Wrong attempt (wrong path OR wrong method): all progress is lost.
    statesByIp.delete(ip);
    return "NO_MATCH";
  }

  const nextStep = step + 1;
  if (nextStep === config.sequencePaths.length) {
    statesByIp.delete(ip);
    return "COMPLETED";
  }

  statesByIp.set(ip, { step: nextStep, lastActionAt: now });
  return "PROGRESSED";
}

/** Number of IPs in the middle of a sequence (for tests; deliberately not a metric). */
export function sequenceStateCount(): number {
  return statesByIp.size;
}
