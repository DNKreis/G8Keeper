import { browser } from "wxt/browser";
import { DEFAULT_SETTINGS, type InstanceRuntime, type Settings } from "./types";

/**
 * Settings (in clear, `storage.local`) and the instances' display state
 * (`storage.session`: in memory, cleared on lock and when the browser
 * closes).
 *
 * The background is the only writer of the display state; the popup reads
 * it and redraws on `storage.onChanged`.
 */

const SETTINGS_KEY = "settings";
const RUNTIME_KEY = "runtime";

export async function getSettings(): Promise<Settings> {
  const stored = (await browser.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...stored };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await browser.storage.local.set({ [SETTINGS_KEY]: settings });
}

export type RuntimeMap = Record<string, InstanceRuntime>;

export async function getRuntime(): Promise<RuntimeMap> {
  return ((await browser.storage.session.get(RUNTIME_KEY))[RUNTIME_KEY] as RuntimeMap | undefined) ?? {};
}

let queue: Promise<unknown> = Promise.resolve();

/** Serialised writes: two concurrent updates do not overwrite each other. */
export function updateRuntime(mutate: (runtime: RuntimeMap) => void): Promise<RuntimeMap> {
  const next = queue.then(async () => {
    const runtime = await getRuntime();
    mutate(runtime);
    await browser.storage.session.set({ [RUNTIME_KEY]: runtime });
    return runtime;
  });
  queue = next.catch(() => undefined);
  return next;
}

export function patchInstance(id: string, patch: Partial<InstanceRuntime>): Promise<RuntimeMap> {
  return updateRuntime((runtime) => {
    runtime[id] = { ...runtime[id], ...patch };
  });
}

export async function clearRuntime(): Promise<void> {
  await queue;
  await browser.storage.session.remove(RUNTIME_KEY);
}

export function onRuntimeChange(callback: (runtime: RuntimeMap) => void): void {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && RUNTIME_KEY in changes) callback((changes[RUNTIME_KEY]?.newValue as RuntimeMap | undefined) ?? {});
  });
}

/** Messages from the extension's pages to the background. */
export type Message =
  | { type: "knock"; id: string }
  | { type: "probe"; id?: string }
  | { type: "choose"; id: string; duration: string }
  | { type: "activity" }
  | { type: "unlocked" }
  | { type: "lock" }
  | { type: "settingsChanged" }
  | { type: "instancesChanged" };

/** No answer expected: the result arrives through `storage.session`. */
export function send(message: Message): void {
  browser.runtime.sendMessage(message).catch(() => undefined);
}
