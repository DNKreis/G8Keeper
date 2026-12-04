import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { changePassword, createVault, hasVault, isUnlocked, lock, readVault, resetVault, unlock, writeVault } from "../lib/vault";
import { instance } from "./helpers";

// Few iterations: the derivation is the same, the tests stay fast.
const ITER = 1_000;

beforeEach(() => fakeBrowser.reset());

describe("vault", () => {
  it("is created unlocked and empty", async () => {
    expect(await hasVault()).toBe(false);
    await createVault("correct horse", ITER);
    expect(await hasVault()).toBe(true);
    expect(await isUnlocked()).toBe(true);
    expect(await readVault()).toEqual({ instances: [] });
  });

  it("refuses a too short password and a second creation", async () => {
    await expect(createVault("short", ITER)).rejects.toThrow(/at least 8/);
    await createVault("correct horse", ITER);
    await expect(createVault("correct horse", ITER)).rejects.toThrow(/already exists/);
  });

  it("never stores the segments or the password in clear", async () => {
    await createVault("correct horse", ITER);
    await writeVault({ instances: [instance({ paths: ["/secret-one", "/secret-two", "/secret-three"] })] });
    const local = JSON.stringify(await fakeBrowser.storage.local.get());
    const session = JSON.stringify(await fakeBrowser.storage.session.get());
    for (const dump of [local, session]) {
      expect(dump).not.toContain("secret-one");
      expect(dump).not.toContain("correct horse");
    }
  });

  it("locks, refuses the wrong password, reopens with the right one", async () => {
    await createVault("correct horse", ITER);
    await writeVault({ instances: [instance()] });
    await lock();
    expect(await isUnlocked()).toBe(false);
    await expect(readVault()).rejects.toThrow(/locked/);
    await expect(writeVault({ instances: [] })).rejects.toThrow(/locked/);

    expect(await unlock("wrong words")).toBe(false);
    expect(await isUnlocked()).toBe(false);
    expect(await unlock("correct horse")).toBe(true);
    expect((await readVault()).instances).toEqual([instance()]);
  });

  it("encrypts each write with a fresh IV", async () => {
    await createVault("correct horse", ITER);
    const ivOf = async () => ((await fakeBrowser.storage.local.get("vault"))["vault"] as { iv: string }).iv;
    const first = await ivOf();
    await writeVault({ instances: [] });
    expect(await ivOf()).not.toBe(first);
  });

  it("changes the password without losing the instances", async () => {
    await createVault("correct horse", ITER);
    await writeVault({ instances: [instance()] });
    await expect(changePassword("wrong words", "new words", ITER)).rejects.toThrow(/wrong/);
    await changePassword("correct horse", "new words", ITER);
    await lock();
    expect(await unlock("correct horse")).toBe(false);
    expect(await unlock("new words")).toBe(true);
    expect((await readVault()).instances).toEqual([instance()]);
  });

  it("reset erases everything", async () => {
    await createVault("correct horse", ITER);
    await resetVault();
    expect(await hasVault()).toBe(false);
    expect(await isUnlocked()).toBe(false);
  });
});
