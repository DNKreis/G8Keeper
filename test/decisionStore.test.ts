import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPendingDecision, resolvePendingDecision } from "../src/services/decisionStore.ts";
import { type FetchCall, mockFetch } from "./helpers.ts";

const DECISION_MS = 120_000; // default DECISION_TIMEOUT_SECONDS
const HOUR = 3_600_000;

const hipeCalls = (calls: FetchCall[]) => calls.filter((c) => c.url.startsWith("http://hipe.invalid"));
const fortigateAdds = (calls: FetchCall[]) =>
  calls.filter((c) => (c.body as { commands?: { command: string }[] }).commands?.[0]?.command === "add");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("trust duration choice", () => {
  it("the user's choice is applied at once, only once", async () => {
    const { calls } = mockFetch();
    const id = createPendingDecision("203.0.113.40");

    expect(resolvePendingDecision(id, "203.0.113.40", "24h")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(hipeCalls(calls)).toHaveLength(1);
    expect(Date.parse((hipeCalls(calls)[0]?.body as { expiresAt: string }).expiresAt)).toBe(Date.now() + 24 * HOUR);
    expect(fortigateAdds(calls)).toHaveLength(1);

    // Double click, replayed request, then the timeout: nothing more.
    expect(resolvePendingDecision(id, "203.0.113.40", "1h")).toBe(false);
    await vi.advanceTimersByTimeAsync(DECISION_MS);
    expect(hipeCalls(calls)).toHaveLength(1);
  });

  it("without an answer in time, 1h is applied automatically", async () => {
    const { calls } = mockFetch();
    const id = createPendingDecision("203.0.113.41");

    await vi.advanceTimersByTimeAsync(DECISION_MS - 1);
    expect(hipeCalls(calls)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);

    expect(hipeCalls(calls)).toHaveLength(1);
    expect(hipeCalls(calls)[0]?.body).toMatchObject({ value: "203.0.113.41" });
    expect(Date.parse((hipeCalls(calls)[0]?.body as { expiresAt: string }).expiresAt)).toBe(Date.now() + HOUR);
    expect(fortigateAdds(calls)).toHaveLength(1);
    // Too late to choose.
    expect(resolvePendingDecision(id, "203.0.113.41", "24h")).toBe(false);
  });

  it("a decision can only be made from the IP that completed the sequence", async () => {
    const { calls } = mockFetch();
    const id = createPendingDecision("203.0.113.42");

    expect(resolvePendingDecision(id, "203.0.113.99", "24h")).toBe(false);
    expect(resolvePendingDecision("unknown", "203.0.113.42", "24h")).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(0);
    // The real IP can still choose.
    expect(resolvePendingDecision(id, "203.0.113.42", "6h")).toBe(true);
  });
});
