import { browser } from "wxt/browser";

/**
 * When the access granted by the last sequence ends, per instance.
 *
 * Kept in clear in `storage.local`: it has to outlive the automatic lock
 * and a browser restart (an access lasts up to 24 h, the vault locks after
 * 1 h). It only holds instance ids and times: no name, host or segment.
 *
 * An estimate: the server does not tell the real end. It never shortens an
 * access, so a longer one granted earlier to the same IP may still run.
 */
export interface Access {
  expiresAt: number;
  /** The reminder was already shown. */
  reminded?: boolean;
}

export type AccessMap = Record<string, Access>;

const ACCESS_KEY = "access";
/** The reminder comes this long before the end. */
export const REMINDER_MS = 10 * 60_000;

const UNIT_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** `6h` → milliseconds; `null` if the format is unknown. */
export function parseDuration(value: string): number | null {
  const match = /^(\d+)([mhd])$/.exec(value);
  const unit = UNIT_MS[match?.[2] ?? ""];
  return match && unit ? Number(match[1]) * unit : null;
}

/** The server's default duration is not in its page: the shortest one is a safe guess (1 h today). */
export function shortestDuration(durations: string[]): number | null {
  const all = durations.map(parseDuration).filter((d) => d !== null);
  return all.length ? Math.min(...all) : null;
}

export async function getAccess(): Promise<AccessMap> {
  return ((await browser.storage.local.get(ACCESS_KEY))[ACCESS_KEY] as AccessMap | undefined) ?? {};
}

let queue: Promise<unknown> = Promise.resolve();

/** Serialised writes, like `updateRuntime`. */
export function updateAccess(mutate: (access: AccessMap) => void): Promise<AccessMap> {
  const next = queue.then(async () => {
    const access = await getAccess();
    mutate(access);
    await browser.storage.local.set({ [ACCESS_KEY]: access });
    return access;
  });
  queue = next.catch(() => undefined);
  return next;
}

export function onAccessChange(callback: (access: AccessMap) => void): void {
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && ACCESS_KEY in changes) callback((changes[ACCESS_KEY]?.newValue as AccessMap | undefined) ?? {});
  });
}
