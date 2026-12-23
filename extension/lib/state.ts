import { browser } from "wxt/browser";
import { DEFAULT_SETTINGS, type InstanceRuntime, type Settings } from "./types";
import { isUnlocked } from "./vault";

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

/**
 * Serialised writes: two concurrent updates do not overwrite each other.
 * Once locked, nothing is written any more: work still in progress must
 * not bring back the state the lock has just cleared.
 */
export function updateRuntime(mutate: (runtime: RuntimeMap) => void): Promise<RuntimeMap> {
  const next = queue.then(async () => {
    if (!(await isUnlocked())) return {};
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

/**
 * The background has just started: a sequence or a choice still marked as
 * in progress was cut short with the previous one (the browser stops it
 * at will). Without this, its buttons would stay disabled.
 */
export function recoverInterrupted(): Promise<RuntimeMap> {
  return updateRuntime((runtime) => {
    for (const state of Object.values(runtime)) {
      if (state.knock?.status === "running") {
        state.knock = { status: "error", message: "Sequence interrupted by the browser, please try again.", at: Date.now() };
      }
      if (state.decision?.sending) state.decision = { ...state.decision, sending: false };
    }
  });
}

export function clearRuntime(): Promise<void> {
  const next = queue.then(() => browser.storage.session.remove(RUNTIME_KEY));
  queue = next.catch(() => undefined);
  return next;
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
