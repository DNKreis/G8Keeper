import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bridgeFortigateWhitelist, replayPendingFortigateRemovals } from "../src/services/fortigateApi.ts";
import { listPendingRemovals } from "../src/services/fortigatePersistence.ts";
import { json, mockFetch } from "./helpers.ts";

const FORTIGATE = "http://fortigate.invalid/api/v2/monitor/system/external-resource/dynamic";
const PENDING = process.env["FORTIGATE_PENDING_REMOVALS_PATH"] as string;
const BRIDGE_MS = 300_000; // default FORTIGATE_BRIDGE_DURATION_SECONDS

beforeEach(() => {
  rmSync(PENDING, { force: true });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Fortigate bridge", () => {
  it("adds the IP to the dynamic object then removes it when due", async () => {
    const { calls } = mockFetch(() => json(200, {}));
    bridgeFortigateWhitelist("::ffff:203.0.113.20");
    await vi.advanceTimersByTimeAsync(0);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: FORTIGATE,
      method: "POST",
      headers: { authorization: "Bearer test-fortigate-key" },
      body: { commands: [{ name: "TEST-DYN-WHITELIST", command: "add", entries: ["203.0.113.20"] }] },
    });
    expect(listPendingRemovals()).toMatchObject([{ ip: "203.0.113.20", removeAt: Date.now() + BRIDGE_MS }]);

    await vi.advanceTimersByTimeAsync(BRIDGE_MS - 1);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);

    expect(calls[1]?.body).toMatchObject({ commands: [{ command: "remove", entries: ["203.0.113.20"] }] });
    expect(listPendingRemovals()).toEqual([]);
  });

  it("the pending removal is cleared even if Fortigate refuses the command", async () => {
    mockFetch(() => json(500, {}));
    bridgeFortigateWhitelist("203.0.113.21");
    await vi.advanceTimersByTimeAsync(BRIDGE_MS);
    expect(listPendingRemovals()).toEqual([]);
  });

  it("a network error does not crash the application", async () => {
    mockFetch(() => {
      throw new TypeError("fetch failed");
    });
    expect(() => bridgeFortigateWhitelist("203.0.113.22")).not.toThrow();
    await vi.advanceTimersByTimeAsync(BRIDGE_MS);
    expect(listPendingRemovals()).toEqual([]);
  });
});

describe("replay at startup", () => {
  function persist(entries: unknown): void {
    mkdirSync(dirname(PENDING), { recursive: true });
    writeFileSync(PENDING, typeof entries === "string" ? entries : JSON.stringify(entries));
  }

  it("removes an overdue IP at once, the others later", async () => {
    const { calls } = mockFetch(() => json(200, {}));
    persist([
      { id: "late", ip: "203.0.113.30", removeAt: Date.now() - 60_000 },
      { id: "soon", ip: "203.0.113.31", removeAt: Date.now() + 60_000 },
    ]);

    replayPendingFortigateRemovals();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.map((c) => (c.body as { commands: { entries: string[] }[] }).commands[0]?.entries[0])).toEqual([
      "203.0.113.30",
    ]);
    expect(listPendingRemovals().map((e) => e.id)).toEqual(["soon"]);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(2);
    expect(listPendingRemovals()).toEqual([]);
  });

  it("a missing or corrupted file gives an empty list", () => {
    expect(listPendingRemovals()).toEqual([]);
    persist("{not json");
    expect(listPendingRemovals()).toEqual([]);
    persist({ not: "an array" });
    expect(listPendingRemovals()).toEqual([]);
    expect(() => replayPendingFortigateRemovals()).not.toThrow();
  });

  it("an unwritable persistence file does not crash the application", async () => {
    const { calls } = mockFetch(() => json(200, {}));
    // The file's parent folder is a file: neither mkdir nor the write can succeed.
    mkdirSync(dirname(PENDING), { recursive: true });
    writeFileSync(`${PENDING}.blocker`, "");
    vi.stubEnv("FORTIGATE_PENDING_REMOVALS_PATH", `${PENDING}.blocker/pending.json`);
    vi.resetModules();
    const fortigate = await import("../src/services/fortigateApi.ts");
    try {
      expect(() => fortigate.bridgeFortigateWhitelist("203.0.113.23")).not.toThrow();
      // The removal stays scheduled in memory.
      await vi.advanceTimersByTimeAsync(BRIDGE_MS);
      expect(calls.map((c) => (c.body as { commands: { command: string }[] }).commands[0]?.command)).toEqual(["add", "remove"]);
    } finally {
      vi.unstubAllEnvs();
      rmSync(`${PENDING}.blocker`, { force: true });
    }
  });
});
