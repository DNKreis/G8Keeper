import { describe, expect, it } from "vitest";
import { exportConfig, importConfig, mergeInstances } from "../lib/transfer";
import { DEFAULT_SETTINGS } from "../lib/types";
import { instance } from "./helpers";

const ITER = 1_000;
const settings = { ...DEFAULT_SETTINGS, periodicProbe: true, autoLockMinutes: 30 };

describe("export / import", () => {
  it("round-trips, encrypted, with nothing in clear", async () => {
    const instances = [instance({ paths: ["/secret-one", "/secret-two", "/secret-three"] })];
    const file = await exportConfig({ instances, settings }, "export password", ITER);
    expect(file).not.toContain("secret-one");
    expect(file).not.toContain("export password");
    expect(JSON.parse(file)).toMatchObject({ format: "g8keeper-export", version: 1, kdf: { iterations: ITER } });
    expect(await importConfig(file, "export password")).toEqual({ instances, settings, rejected: 0 });
  });

  it("refuses a too short password on export", async () => {
    await expect(exportConfig({ instances: [], settings }, "short", ITER)).rejects.toThrow(/at least 8/);
  });

  it("reports a wrong password, a foreign or tampered file", async () => {
    const file = await exportConfig({ instances: [instance()], settings }, "export password", ITER);
    await expect(importConfig(file, "other password")).rejects.toThrow(/Wrong password/);
    await expect(importConfig("not json", "x")).rejects.toThrow(/not a G8Keeper export/);
    await expect(importConfig('{"format":"other"}', "x")).rejects.toThrow(/not a G8Keeper export/);
    const altered = JSON.parse(file) as { data: string };
    altered.data = altered.data.replace(/^./, (c) => (c === "A" ? "B" : "A"));
    await expect(importConfig(JSON.stringify(altered), "export password")).rejects.toThrow(/tampered/);
  });

  it("drops invalid instances and replaces invalid settings with defaults", async () => {
    const bad = { ...instance({ id: "bad" }), paths: ["/one"] };
    const file = await exportConfig(
      { instances: [instance(), bad], settings: { ...settings, probeTimeoutMs: -5 } as typeof settings },
      "export password",
      ITER,
    );
    const result = await importConfig(file, "export password");
    expect(result.instances.map((i) => i.id)).toEqual(["i1"]);
    expect(result.rejected).toBe(1);
    expect(result.settings).toEqual({ ...settings, probeTimeoutMs: DEFAULT_SETTINGS.probeTimeoutMs });
  });
});

describe("mergeInstances", () => {
  const a = instance({ id: "a", name: "Home" });
  const b = instance({ id: "b", name: "Office" });

  it("replaces everything", () => {
    expect(mergeInstances([a], [b], "replace")).toEqual([b]);
  });

  it("adds, updates a known instance, renames a name already used", () => {
    const updated = { ...a, delayMs: 900 };
    const homonym = instance({ id: "c", name: "home" });
    const homonym2 = instance({ id: "d", name: "Home" });
    expect(mergeInstances([a], [updated, b, homonym, homonym2], "merge").map((i) => [i.id, i.name, i.delayMs])).toEqual([
      ["a", "Home", 900],
      ["b", "Office", 0],
      ["c", "home (imported)", 0],
      ["d", "Home (imported 2)", 0],
    ]);
  });
});
