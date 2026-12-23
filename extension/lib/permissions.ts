import { browser } from "wxt/browser";
import type { Instance } from "./types";
import { originPatterns } from "./validation";

/**
 * Gives back the host permissions no instance uses any more. Starts from
 * what is really granted, not from the previous instances: also works
 * without the vault (reset with a forgotten password). Patterns covering
 * every host are left alone: the extension never asks for them, only the
 * user can have granted them.
 */
export async function releaseUnusedOrigins(instances: Instance[]): Promise<void> {
  const used = new Set(instances.flatMap(originPatterns));
  const { origins = [] } = await browser.permissions.getAll();
  const unused = origins.filter((o) => !used.has(o) && !/^(<all_urls>|[^:]+:\/\/\*\/)/.test(o));
  if (unused.length) await browser.permissions.remove({ origins: unused }).catch(() => false);
}
