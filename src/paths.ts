/**
 * The application's fixed paths. Grouped here because config.ts rejects
 * them as SEQUENCE_PATHS segments: a segment equal to one of them could
 * never be matched.
 */

/** Success page, served after a complete sequence (see successRoute.ts). */
export const SUCCESS_PATH = "/success";

/** Trust duration choice (see chooseDurationRoute.ts). */
export const CHOOSE_DURATION_PATH = "/choose-duration";

/**
 * Paths requested automatically by browsers, ignored by the sequence
 * engine (see sequenceMiddleware.ts).
 */
export const IGNORED_NOISE_PATHS: ReadonlySet<string> = new Set([
  "/favicon.ico",
  "/robots.txt",
  "/apple-touch-icon.png",
  "/apple-touch-icon-precomposed.png",
]);
