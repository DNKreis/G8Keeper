import { DEFAULT_SETTINGS, type Instance, type Settings } from "./types";
import { validateInstance } from "./validation";
import { checkPassword, decrypt, deriveRawKey, encrypt, fromBase64, PBKDF2_ITERATIONS, randomBytes, toBase64 } from "./vault";

/**
 * Export / import of the configuration (instances and settings) between
 * browsers or as a backup.
 *
 * The file holds the sequences' secret segments: it is always encrypted
 * (PBKDF2 + AES-GCM, like the vault) with a password chosen at export,
 * which may differ from the master password.
 */

export const EXPORT_FORMAT = "g8keeper-export";

interface ExportFile {
  format: typeof EXPORT_FORMAT;
  version: 1;
  exportedAt: string;
  kdf: { name: "PBKDF2"; hash: "SHA-256"; iterations: number; salt: string };
  iv: string;
  data: string;
}

export interface ExportPayload {
  instances: Instance[];
  settings: Settings;
}

export async function exportConfig(payload: ExportPayload, password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  checkPassword(password);
  const salt = randomBytes(16);
  const raw = await deriveRawKey(password, salt, iterations);
  const file: ExportFile = {
    format: EXPORT_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations, salt: toBase64(salt) },
    ...(await encrypt(raw, payload)),
  };
  return JSON.stringify(file, null, 2);
}

export interface ImportResult extends ExportPayload {
  /** Instances dropped because invalid (file edited by hand, other version…). */
  rejected: number;
}

function isExportFile(value: unknown): value is ExportFile {
  const v = value as Partial<ExportFile> | null;
  return (
    v?.format === EXPORT_FORMAT &&
    v.version === 1 &&
    v.kdf?.name === "PBKDF2" &&
    v.kdf.hash === "SHA-256" &&
    Number.isInteger(v.kdf.iterations) &&
    v.kdf.iterations > 0 &&
    typeof v.kdf.salt === "string" &&
    typeof v.iv === "string" &&
    typeof v.data === "string"
  );
}

function sanitizeInstance(value: unknown): Instance | null {
  const v = value as Partial<Instance> | null;
  if (!v || typeof v !== "object") return null;
  const instance: Instance = {
    id: typeof v.id === "string" && v.id ? v.id : crypto.randomUUID(),
    name: typeof v.name === "string" ? v.name.trim() : "",
    color: typeof v.color === "string" ? v.color : "",
    baseUrl: typeof v.baseUrl === "string" ? v.baseUrl : "",
    paths: Array.isArray(v.paths) ? v.paths.filter((p): p is string => typeof p === "string") : [],
    delayMs: typeof v.delayMs === "number" ? v.delayMs : NaN,
    probeUrl: typeof v.probeUrl === "string" ? v.probeUrl : "",
  };
  return Object.keys(validateInstance(instance).errors).length === 0 ? instance : null;
}

function sanitizeSettings(value: unknown): Settings {
  const v = (value ?? {}) as Partial<Record<keyof Settings, unknown>>;
  const int = (x: unknown, min: number, max: number, fallback: number) =>
    typeof x === "number" && Number.isInteger(x) && x >= min && x <= max ? x : fallback;
  return {
    autoLockMinutes: int(v.autoLockMinutes, 1, 1440, DEFAULT_SETTINGS.autoLockMinutes),
    periodicProbe: typeof v.periodicProbe === "boolean" ? v.periodicProbe : DEFAULT_SETTINGS.periodicProbe,
    probeIntervalMinutes: int(v.probeIntervalMinutes, 1, 1440, DEFAULT_SETTINGS.probeIntervalMinutes),
    probeTimeoutMs: int(v.probeTimeoutMs, 500, 30000, DEFAULT_SETTINGS.probeTimeoutMs),
  };
}

/** Throws a readable error: file not recognised, or wrong password. */
export async function importConfig(text: string, password: string): Promise<ImportResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("This file is not a G8Keeper export.");
  }
  if (!isExportFile(parsed)) throw new Error("This file is not a G8Keeper export (or is from an unsupported version).");

  const raw = await deriveRawKey(password, fromBase64(parsed.kdf.salt), parsed.kdf.iterations);
  let payload: Partial<ExportPayload>;
  try {
    payload = await decrypt<Partial<ExportPayload>>(raw, parsed.iv, parsed.data);
  } catch {
    throw new Error("Wrong password, or tampered file.");
  }
  const list = Array.isArray(payload.instances) ? payload.instances : [];
  const instances = list.map(sanitizeInstance).filter((i) => i !== null);
  return { instances, settings: sanitizeSettings(payload.settings), rejected: list.length - instances.length };
}

/**
 * `replace`: the imported instances replace everything.
 * `merge`: they are added; an instance already present (same id) is
 * updated, a name already used by another one gets the "(imported)" suffix.
 */
export function mergeInstances(existing: Instance[], imported: Instance[], mode: "merge" | "replace"): Instance[] {
  if (mode === "replace") return imported;
  const result = [...existing];
  for (const incoming of imported) {
    const index = result.findIndex((i) => i.id === incoming.id);
    if (index >= 0) {
      result[index] = incoming;
      continue;
    }
    let name = incoming.name;
    const taken = (n: string) => result.some((i) => i.name.trim().toLowerCase() === n.toLowerCase());
    for (let k = 1; taken(name); k++) name = `${incoming.name} (imported${k > 1 ? ` ${k}` : ""})`;
    result.push({ ...incoming, name });
  }
  return result;
}
