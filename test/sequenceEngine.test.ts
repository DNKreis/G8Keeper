import { describe, expect, it } from "vitest";
import { evaluateAttempt, sequenceStateCount } from "../src/services/sequenceEngine.ts";

// Sequence from vitest.config.ts: /seg-aaa111, /seg-bbb222, /seg-ccc333; 20 s between two steps.
const [A, B, C] = ["/seg-aaa111", "/seg-bbb222", "/seg-ccc333"];
const T0 = 1_000_000;

// State is kept per IP inside the module: one IP per test.
describe("evaluateAttempt", () => {
  it("completes the sequence played in order, with GET", () => {
    const ip = "198.51.100.1";
    expect(evaluateAttempt(ip, "GET", A, T0)).toBe("PROGRESSED");
    expect(evaluateAttempt(ip, "GET", B, T0 + 1000)).toBe("PROGRESSED");
    expect(evaluateAttempt(ip, "GET", C, T0 + 2000)).toBe("COMPLETED");
  });

  it("a completed sequence cannot be replayed: it must start over", () => {
    const ip = "198.51.100.2";
    evaluateAttempt(ip, "GET", A, T0);
    evaluateAttempt(ip, "GET", B, T0);
    expect(evaluateAttempt(ip, "GET", C, T0)).toBe("COMPLETED");
    expect(evaluateAttempt(ip, "GET", C, T0)).toBe("NO_MATCH");
    expect(evaluateAttempt(ip, "GET", B, T0)).toBe("NO_MATCH");
  });

  it("an error, even right before the last step, resets everything", () => {
    const ip = "198.51.100.3";
    evaluateAttempt(ip, "GET", A, T0);
    evaluateAttempt(ip, "GET", B, T0);
    expect(evaluateAttempt(ip, "GET", "/other", T0)).toBe("NO_MATCH");
    // The last segment alone is no longer enough.
    expect(evaluateAttempt(ip, "GET", C, T0)).toBe("NO_MATCH");
  });

  it("the first segment played after an error starts over normally", () => {
    const ip = "198.51.100.4";
    evaluateAttempt(ip, "GET", A, T0);
    evaluateAttempt(ip, "GET", "/other", T0);
    expect(evaluateAttempt(ip, "GET", A, T0)).toBe("PROGRESSED");
    expect(evaluateAttempt(ip, "GET", B, T0)).toBe("PROGRESSED");
    expect(evaluateAttempt(ip, "GET", C, T0)).toBe("COMPLETED");
  });

  it("the right path with a method other than GET counts as an error", () => {
    const ip = "198.51.100.5";
    evaluateAttempt(ip, "GET", A, T0);
    expect(evaluateAttempt(ip, "POST", B, T0)).toBe("NO_MATCH");
    expect(evaluateAttempt(ip, "GET", B, T0)).toBe("NO_MATCH");
    expect(evaluateAttempt(ip, "HEAD", A, T0)).toBe("NO_MATCH");
  });

  it("progress expires past the delay between two steps", () => {
    const ip = "198.51.100.6";
    evaluateAttempt(ip, "GET", A, T0);
    expect(evaluateAttempt(ip, "GET", B, T0 + 20_000)).toBe("PROGRESSED"); // exactly the delay: accepted
    expect(evaluateAttempt(ip, "GET", C, T0 + 40_001)).toBe("NO_MATCH"); // 20.001 s after B
  });

  it("the delay runs from the last validated step, not from the start", () => {
    const ip = "198.51.100.7";
    evaluateAttempt(ip, "GET", A, T0);
    evaluateAttempt(ip, "GET", B, T0 + 19_000);
    expect(evaluateAttempt(ip, "GET", C, T0 + 38_000)).toBe("COMPLETED");
  });

  it("each IP has its own progress", () => {
    const [ip1, ip2] = ["198.51.100.8", "198.51.100.9"];
    evaluateAttempt(ip1, "GET", A, T0);
    evaluateAttempt(ip2, "GET", "/probe", T0); // ip2's error does not affect ip1
    evaluateAttempt(ip1, "GET", B, T0);
    expect(evaluateAttempt(ip2, "GET", C, T0)).toBe("NO_MATCH");
    expect(evaluateAttempt(ip1, "GET", C, T0)).toBe("COMPLETED");
  });

  it("case and path variants do not pass", () => {
    const ip = "198.51.100.10";
    expect(evaluateAttempt(ip, "GET", A.toUpperCase(), T0)).toBe("NO_MATCH");
    expect(evaluateAttempt(ip, "GET", `${A}/`, T0)).toBe("NO_MATCH");
    expect(evaluateAttempt(ip, "GET", A.slice(1), T0)).toBe("NO_MATCH");
  });

  it("an IP sending only errors leaves no state in memory", () => {
    const before = sequenceStateCount();
    for (let i = 0; i < 1000; i++) {
      evaluateAttempt(`2001:db8::${i.toString(16)}`, "GET", "/probe", T0);
    }
    expect(sequenceStateCount()).toBe(before);

    // Progress abandoned then broken by an error is forgotten too.
    const ip = "198.51.100.11";
    evaluateAttempt(ip, "GET", A, T0);
    expect(sequenceStateCount()).toBe(before + 1);
    evaluateAttempt(ip, "GET", "/probe", T0);
    expect(sequenceStateCount()).toBe(before);
  });

  it("expired progress of IPs that never come back is swept", () => {
    const later = T0 + 10_000_000;
    for (let i = 0; i < 100; i++) evaluateAttempt(`2001:db8::${i.toString(16)}`, "GET", A, later);
    const withAbandoned = sequenceStateCount();
    // Another IP, well past the step timeout: the sweep runs.
    evaluateAttempt("198.51.100.200", "GET", "/other", later + 60_000);
    expect(sequenceStateCount()).toBe(withAbandoned - 100);
  });
});
