import { beforeEach, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { clearRuntime, getRuntime, getSettings, patchInstance, recoverInterrupted, saveSettings } from "../lib/state";
import { DEFAULT_SETTINGS } from "../lib/types";
import { createVault, lock } from "../lib/vault";

beforeEach(async () => {
  fakeBrowser.reset();
  await createVault("password", 1_000);
});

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

it("writes no state any more once locked", async () => {
  await patchInstance("a", { knock: { status: "running", step: 1, total: 3 } });
  await lock();
  await clearRuntime();
  await patchInstance("a", { knock: { status: "success", at: 1 } });
  expect(await getRuntime()).toEqual({});
});

it("frees the buttons of a sequence or a choice cut short", async () => {
  await patchInstance("a", { knock: { status: "running", step: 1, total: 3 } });
  await patchInstance("b", { knock: { status: "success", at: 1 }, decision: { decisionId: "x", durations: ["1h"], expiresAt: 2, sending: true } });
  await recoverInterrupted();
  const { a, b } = await getRuntime();
  expect(a?.knock).toMatchObject({ status: "error", message: expect.stringMatching(/interrupted/) });
  expect(b).toMatchObject({ knock: { status: "success", at: 1 }, decision: { sending: false } });
});
