import { describe, expect, it } from "vitest";
import { DEFAULT_STEP_TIMEOUT_SECONDS, MIN_SEGMENT_LENGTH, SEGMENT_PATTERN } from "../src/config.ts";
import { CHOOSE_DURATION_PATH, IGNORED_NOISE_PATHS, SUCCESS_PATH } from "../src/paths.ts";
import { ALLOWED_DURATIONS } from "../src/services/hipeApi.ts";
import { renderSuccessPage } from "../src/views/successPage.ts";

/**
 * The extension (extension/ folder) copies a few server rules to check an
 * instance before knocking, and reads the success page. It is a separate
 * package: these tests catch a server change the extension did not follow.
 * Non-literal paths: the server's typecheck stays out of the extension.
 */
const VALIDATION = "../extension/lib/validation.ts";
const KNOCK = "../extension/lib/knock.ts";

interface ExtensionValidation {
  RESERVED_PATHS: ReadonlySet<string>;
  MIN_SEGMENT_LENGTH: number;
  SEGMENT_PATTERN: RegExp;
  SERVER_STEP_TIMEOUT_MS: number;
}

interface ExtensionKnock {
  parseDecision(html: string): { decisionId: string; durations: string[]; timeoutSeconds: number } | null;
}

describe("contract between the server and the browser extension", () => {
  it("the extension validates segments with the server's rules", async () => {
    const ext = (await import(VALIDATION)) as ExtensionValidation;
    expect([...ext.RESERVED_PATHS].sort()).toEqual([SUCCESS_PATH, CHOOSE_DURATION_PATH, ...IGNORED_NOISE_PATHS].sort());
    expect(ext.MIN_SEGMENT_LENGTH).toBe(MIN_SEGMENT_LENGTH);
    expect(ext.SEGMENT_PATTERN.source).toBe(SEGMENT_PATTERN.source);
    expect(ext.SERVER_STEP_TIMEOUT_MS).toBe(DEFAULT_STEP_TIMEOUT_SECONDS * 1000);
  });

  it("the extension reads the decision from the success page", async () => {
    const ext = (await import(KNOCK)) as ExtensionKnock;
    expect(ext.parseDecision(renderSuccessPage("abc123", "192.0.2.1", "nonce"))).toEqual({
      decisionId: "abc123",
      durations: [...ALLOWED_DURATIONS],
      timeoutSeconds: 120,
    });
  });

  it("the success page is the one the clients are tested with", async () => {
    // Deliberate change: `npm test -- -u`, then run the extension's and the Android app's tests.
    await expect(renderSuccessPage("abc123", "192.0.2.1", "nonce")).toMatchFileSnapshot("../contract/success-page.html");
  });
});
