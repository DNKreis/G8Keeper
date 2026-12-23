import { beforeEach, expect, it, vi } from "vitest";
import { browser } from "wxt/browser";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { getAccess, parseDuration, shortestDuration, updateAccess } from "../lib/access";
import { formatRemaining } from "../lib/dom";
import { releaseUnusedOrigins } from "../lib/permissions";
import { instance } from "./helpers";

beforeEach(() => fakeBrowser.reset());

it("reads the server's durations, ignores unknown formats", () => {
  expect(parseDuration("6h")).toBe(6 * 3_600_000);
  expect(parseDuration("30m")).toBe(30 * 60_000);
  expect(parseDuration("forever")).toBeNull();
  expect(shortestDuration(["6h", "1h", "?"])).toBe(3_600_000);
  expect(shortestDuration(["?"])).toBeNull();
});

it("formats the time left, rounded up", () => {
  expect(formatRemaining(6 * 3_600_000)).toBe("6 h");
  expect(formatRemaining(5 * 3_600_000 + 11.5 * 60_000)).toBe("5 h 12 min");
  expect(formatRemaining(59.5 * 60_000)).toBe("1 h");
  expect(formatRemaining(10)).toBe("1 min");
});

it("concurrent access updates do not overwrite each other", async () => {
  await Promise.all(["a", "b"].map((id) => updateAccess((all) => { all[id] = { expiresAt: 1 }; })));
  expect(await getAccess()).toEqual({ a: { expiresAt: 1 }, b: { expiresAt: 1 } });
});

it("gives back unused host permissions, never the ones the user granted for every host", async () => {
  const remove = vi.fn();
  vi.spyOn(browser.permissions, "getAll").mockResolvedValue({
    origins: ["https://gate.example.com/*", "https://nas.example.com/*", "https://old.example.com/*", "https://*/*", "<all_urls>"],
  } as never);
  browser.permissions.remove = remove.mockResolvedValue(true);
  await releaseUnusedOrigins([instance()]);
  expect(remove).toHaveBeenCalledExactlyOnceWith({ origins: ["https://old.example.com/*"] });
});
