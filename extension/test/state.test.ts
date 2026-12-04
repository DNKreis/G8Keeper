import { beforeEach, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { clearRuntime, getRuntime, getSettings, patchInstance, saveSettings } from "../lib/state";
import { DEFAULT_SETTINGS } from "../lib/types";

beforeEach(() => fakeBrowser.reset());

it("concurrent state updates do not overwrite each other", async () => {
  await Promise.all([
    patchInstance("a", { probe: { status: "up", at: 1 } }),
    patchInstance("b", { probe: { status: "down", at: 2 } }),
    patchInstance("a", { knock: { status: "success", at: 3 } }),
  ]);
  expect(await getRuntime()).toEqual({
    a: { probe: { status: "up", at: 1 }, knock: { status: "success", at: 3 } },
    b: { probe: { status: "down", at: 2 } },
  });
  await clearRuntime();
  expect(await getRuntime()).toEqual({});
});

it("settings have defaults (lock after 1 h, periodic probe off)", async () => {
  expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
  expect(DEFAULT_SETTINGS).toMatchObject({ autoLockMinutes: 60, periodicProbe: false });
  await saveSettings({ ...DEFAULT_SETTINGS, periodicProbe: true });
  expect((await getSettings()).periodicProbe).toBe(true);
});
