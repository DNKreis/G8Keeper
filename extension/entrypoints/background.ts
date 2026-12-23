import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { type Access, getAccess, parseDuration, REMINDER_MS, shortestDuration, updateAccess } from "../lib/access";
import { formatRemaining } from "../lib/dom";
import { chooseDuration, probe, runKnock } from "../lib/knock";
import { clearRuntime, getRuntime, getSettings, type Message, patchInstance, recoverInterrupted, type RuntimeMap, updateRuntime } from "../lib/state";
import type { Instance } from "../lib/types";
import { isUnlocked, lock, readVault } from "../lib/vault";

/**
 * Background: the only place network requests go out from, so that a
 * sequence carries on even if the user closes the popup.
 *
 * In Chrome it is a service worker the browser stops after ~30 s without
 * an extension API call. A sequence (up to 5 steps several seconds apart)
 * can last longer: `keepAlive` calls a harmless API every 20 s while the
 * work runs.
 */

const AUTOLOCK_ALARM = "autolock";
const PROBE_ALARM = "probe";
const REMINDER_ALARM = "reminder:";
const PROBE_AFTER_KNOCK_MS = 5_000;
const PROBE_AFTER_CHOICE_MS = 3_000;

/** Sequences in progress; locking aborts them. */
const running = new Map<string, AbortController>();
/** Open popups: they show the result themselves, no notification needed. */
const popups = new Set<object>();

async function keepAlive<T>(work: () => Promise<T>): Promise<T> {
  const timer = setInterval(() => void browser.runtime.getPlatformInfo(), 20_000);
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function findInstance(id: string): Promise<Instance | undefined> {
  return (await readVault()).instances.find((i) => i.id === id);
}

/** Same `id`: replaces the previous notification. */
async function notify(id: string, title: string, message: string): Promise<void> {
  await browser.notifications
    .create(id, { type: "basic", iconUrl: browser.runtime.getURL("/icon/128.png"), title, message })
    .catch(() => undefined);
}

async function refreshBadge(runtime?: RuntimeMap): Promise<void> {
  if (!(await isUnlocked())) {
    await browser.action.setBadgeText({ text: "" });
    return;
  }
  const states = Object.values(runtime ?? (await getRuntime()))
    .map((r) => r.probe?.status)
    .filter((s) => s === "up" || s === "down");
  if (states.length === 0) {
    await browser.action.setBadgeText({ text: "" });
    return;
  }
  const up = states.filter((s) => s === "up").length;
  await browser.action.setBadgeText({ text: String(up) });
  await browser.action.setBadgeBackgroundColor({ color: up === states.length ? "#15803d" : up > 0 ? "#b45309" : "#b91c1c" });
}

async function probeInstance(instance: Instance): Promise<void> {
  if (!instance.probeUrl.trim()) return;
  const { probeTimeoutMs } = await getSettings();
  const state = await probe(instance.probeUrl.trim(), probeTimeoutMs);
  // Locked in the meantime: nothing more is written.
  if (!(await isUnlocked())) return;
  await refreshBadge(await patchInstance(instance.id, { probe: state }));
}

async function probeAll(): Promise<void> {
  if (!(await isUnlocked())) return;
  const { instances } = await readVault();
  await Promise.all(instances.map(probeInstance));
}

async function knock(id: string): Promise<void> {
  if (running.has(id)) return;
  const instance = await findInstance(id);
  if (!instance || running.has(id)) return;
  const controller = new AbortController();
  running.set(id, controller);
  const { signal } = controller;
  const finished = () => {
    if (running.get(id) === controller) running.delete(id);
  };
  try {
    await keepAlive(async () => {
      await patchInstance(id, { knock: { status: "running", step: 0, total: instance.paths.length }, decision: undefined });
      const result = await runKnock(instance, {
        signal,
        onStep: (step, total) => patchInstance(id, { knock: { status: "running", step, total } }).then(() => undefined),
      });
      finished();
      if (signal.aborted) return;
      if (!result.ok) {
        await patchInstance(id, { knock: { status: "error", message: result.message, at: Date.now() } });
        if (popups.size === 0) await notify(`knock:${id}`, `${instance.name}: knock failed`, result.message);
        return;
      }
      const decision = result.decision && {
        decisionId: result.decision.decisionId,
        durations: result.decision.durations,
        expiresAt: Date.now() + result.decision.timeoutSeconds * 1000,
      };
      await patchInstance(id, { knock: { status: "success", at: Date.now() }, decision: decision ?? undefined });
      // Without a choice, the server applies its default once the time is up.
      const fallback = decision && shortestDuration(decision.durations);
      if (decision && fallback) await setAccess(id, decision.expiresAt + fallback);
      if (popups.size === 0) {
        await notify(
          `knock:${id}`,
          `${instance.name}: sequence accepted`,
          result.decision
            ? `Open G8Keeper within ${result.decision.timeoutSeconds} s to choose the trust duration, otherwise the default one applies.`
            : "Access granted.",
        );
      }
      await wait(PROBE_AFTER_KNOCK_MS);
      await probeInstance(instance);
    });
  } finally {
    finished();
  }
}

async function setAccess(id: string, expiresAt: number): Promise<void> {
  await updateAccess((access) => {
    access[id] = { expiresAt };
  });
  await scheduleReminder(id, { expiresAt });
}

async function scheduleReminder(id: string, { expiresAt, reminded }: Access): Promise<void> {
  if (reminded || expiresAt <= Date.now()) return;
  await browser.alarms.create(REMINDER_ALARM + id, { when: Math.max(Date.now(), expiresAt - REMINDER_MS) });
}

/** Alarms may not survive a browser restart or an update. */
async function scheduleReminders(): Promise<void> {
  for (const [id, access] of Object.entries(await getAccess())) await scheduleReminder(id, access);
}

async function remind(id: string): Promise<void> {
  const access = (await getAccess())[id];
  if (!access || access.reminded || access.expiresAt <= Date.now()) return;
  await updateAccess((all) => {
    if (all[id]) all[id].reminded = true;
  });
  // Locked: the name is encrypted, the reminder does without it.
  const name = (await isUnlocked()) ? (await findInstance(id))?.name : undefined;
  await notify(
    `reminder:${id}`,
    `${name ?? "G8Keeper"}: access ending soon`,
    `Access ends in ${formatRemaining(access.expiresAt - Date.now())}. Knock again to extend it.`,
  );
}

/** Keyboard shortcut: knocks on the nth instance, in the options' order. */
async function knockByRank(rank: number): Promise<void> {
  if (!(await isUnlocked())) return notify("shortcut", "G8Keeper is locked", "Open it and enter the password, then knock again.");
  const instance = (await readVault()).instances[rank - 1];
  if (!instance) return notify("shortcut", "G8Keeper", `There is no instance number ${rank}.`);
  await touch();
  await knock(instance.id);
}

async function choose(id: string, duration: string): Promise<void> {
  const instance = await findInstance(id);
  const decision = (await getRuntime())[id]?.decision;
  if (!instance || !decision || decision.chosen || decision.sending || Date.now() > decision.expiresAt) return;
  await patchInstance(id, { decision: { ...decision, sending: true, error: undefined } });
  let ok = false;
  let error: string | undefined;
  try {
    ok = await chooseDuration(instance.baseUrl, decision.decisionId, duration);
    if (!ok) error = "Choice refused: time is up or the decision was already used.";
  } catch {
    error = "Server unreachable, please try again.";
  }
  await patchInstance(id, { decision: { ...decision, sending: false, chosen: ok ? duration : undefined, error } });
  const length = parseDuration(duration);
  if (ok && length) await setAccess(id, Date.now() + length);
  if (ok) await keepAlive(() => wait(PROBE_AFTER_CHOICE_MS).then(() => probeInstance(instance)));
}

async function scheduleAlarms(): Promise<void> {
  const settings = await getSettings();
  await browser.alarms.clear(PROBE_ALARM);
  if (!(await isUnlocked())) {
    await browser.alarms.clear(AUTOLOCK_ALARM);
    return;
  }
  if (settings.periodicProbe) {
    await browser.alarms.create(PROBE_ALARM, { periodInMinutes: Math.max(1, settings.probeIntervalMinutes) });
  }
  await browser.alarms.create(AUTOLOCK_ALARM, { when: Date.now() + settings.autoLockMinutes * 60_000 });
}

/** Postpones the automatic lock (the popup or the options are in use). */
async function touch(): Promise<void> {
  if (!(await isUnlocked())) return;
  const { autoLockMinutes } = await getSettings();
  await browser.alarms.create(AUTOLOCK_ALARM, { when: Date.now() + autoLockMinutes * 60_000 });
}

async function lockNow(): Promise<void> {
  for (const controller of running.values()) controller.abort();
  running.clear();
  await lock();
  await clearRuntime();
  await browser.alarms.clear(AUTOLOCK_ALARM);
  await browser.alarms.clear(PROBE_ALARM);
  await refreshBadge();
}

/** Forgets the state of deleted instances, probes the others. */
async function instancesChanged(): Promise<void> {
  const { instances } = await readVault();
  const ids = new Set(instances.map((i) => i.id));
  const runtime = await updateRuntime((r) => {
    for (const id of Object.keys(r)) if (!ids.has(id)) delete r[id];
  });
  await updateAccess((access) => {
    for (const id of Object.keys(access)) if (!ids.has(id)) delete access[id];
  });
  await refreshBadge(runtime);
  await probeAll();
}

async function handle(message: Message): Promise<void> {
  switch (message.type) {
    case "knock":
      return knock(message.id);
    case "probe": {
      if (!message.id) return probeAll();
      const instance = await findInstance(message.id);
      return instance && probeInstance(instance);
    }
    case "choose":
      return choose(message.id, message.duration);
    case "activity":
      return touch();
    case "unlocked":
      await scheduleAlarms();
      return probeAll();
    case "lock":
      return lockNow();
    case "settingsChanged":
      return scheduleAlarms();
    case "instancesChanged":
      return instancesChanged();
  }
}

const logError = (error: unknown) => console.error("g8keeper:", error);

export default defineBackground(() => {
  // First, before any message: its write is queued ahead of a new sequence's.
  recoverInterrupted().catch(logError);

  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    // Only the extension's own pages talk to the background: same id, and
    // a page served from the extension's origin (never a content script or
    // a web page, should one ever be allowed to message it).
    // No answer: the pages follow the result through storage.session.
    if (sender.id !== browser.runtime.id || !sender.url?.startsWith(browser.runtime.getURL("/"))) return;
    handle(message as Message).catch(logError);
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === AUTOLOCK_ALARM) void lockNow();
    if (alarm.name === PROBE_ALARM) void probeAll();
    if (alarm.name.startsWith(REMINDER_ALARM)) remind(alarm.name.slice(REMINDER_ALARM.length)).catch(logError);
  });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== "popup" || port.sender?.id !== browser.runtime.id) return;
    popups.add(port);
    port.onDisconnect.addListener(() => popups.delete(port));
  });

  browser.commands.onCommand.addListener((command) => {
    const rank = /^knock-(\d)$/.exec(command)?.[1];
    if (rank) knockByRank(Number(rank)).catch(logError);
  });

  // Not every browser lets a notification open the popup: then it only closes.
  browser.notifications.onClicked.addListener((id) => {
    void browser.notifications.clear(id);
    browser.action.openPopup().catch(() => undefined);
  });

  // Browser restarted: the session (and so the key) is gone.
  browser.runtime.onStartup.addListener(() => {
    void lockNow();
    scheduleReminders().catch(logError);
  });
  browser.runtime.onInstalled.addListener(() => void scheduleReminders().catch(logError));
});
