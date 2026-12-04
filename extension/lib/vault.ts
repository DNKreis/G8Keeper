import { browser } from "wxt/browser";
import type { VaultData } from "./types";

/**
 * Encrypted vault: the list of instances (including the sequences' secret
 * segments) is never stored in clear.
 *
 * - Key derived from the password with PBKDF2-SHA-256 (random salt stored).
 * - Content encrypted with AES-256-GCM, a fresh random IV on every write.
 * - Once unlocked, the raw key is kept in `storage.session`: in memory
 *   only, cleared when the browser closes or on lock. The password itself
 *   is never kept.
 *
 * The right password is recognised by a successful decryption: GCM
 * authenticates the content, a wrong key always fails.
 */

export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSWORD_LENGTH = 8;

const VAULT_KEY = "vault";
const SESSION_KEY = "vaultKey";

interface StoredVault {
  version: 1;
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

/** Raw AES key (32 bytes) derived from the password. */
export async function deriveRawKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array<ArrayBuffer>> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, material, 256);
  return new Uint8Array(bits);
}

function importAesKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encrypt(raw: Uint8Array<ArrayBuffer>, data: unknown): Promise<{ iv: string; data: string }> {
  const iv = randomBytes(12);
  const plain = new TextEncoder().encode(JSON.stringify(data));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await importAesKey(raw), plain);
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(cipher)) };
}

/** Throws if the key is wrong (or the content was tampered with). */
export async function decrypt<T = VaultData>(raw: Uint8Array<ArrayBuffer>, iv: string, data: string): Promise<T> {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, await importAesKey(raw), fromBase64(data));
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

async function readStored(): Promise<StoredVault | undefined> {
  return (await browser.storage.local.get(VAULT_KEY))[VAULT_KEY] as StoredVault | undefined;
}

async function sessionKey(): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const value = (await browser.storage.session.get(SESSION_KEY))[SESSION_KEY] as string | undefined;
  return value ? fromBase64(value) : undefined;
}

export async function hasVault(): Promise<boolean> {
  return (await readStored()) !== undefined;
}

export async function isUnlocked(): Promise<boolean> {
  return (await sessionKey()) !== undefined;
}

async function store(raw: Uint8Array<ArrayBuffer>, salt: string, iterations: number, data: VaultData): Promise<void> {
  const vault: StoredVault = { version: 1, iterations, salt, ...(await encrypt(raw, data)) };
  await browser.storage.local.set({ [VAULT_KEY]: vault });
}

export function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`The password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
  }
}

/** First run: creates an empty vault and leaves it unlocked. */
export async function createVault(password: string, iterations = PBKDF2_ITERATIONS): Promise<void> {
  checkPassword(password);
  if (await hasVault()) throw new Error("A vault already exists.");
  const salt = randomBytes(16);
  const raw = await deriveRawKey(password, salt, iterations);
  await store(raw, toBase64(salt), iterations, { instances: [] });
  await browser.storage.session.set({ [SESSION_KEY]: toBase64(raw) });
}

/** `true` if the password is right; the key is then kept for the session. */
export async function unlock(password: string): Promise<boolean> {
  const stored = await readStored();
  if (!stored) throw new Error("No vault to unlock.");
  const raw = await deriveRawKey(password, fromBase64(stored.salt), stored.iterations);
  try {
    await decrypt(raw, stored.iv, stored.data);
  } catch {
    return false;
  }
  await browser.storage.session.set({ [SESSION_KEY]: toBase64(raw) });
  return true;
}

export async function lock(): Promise<void> {
  await browser.storage.session.remove(SESSION_KEY);
}

export async function readVault(): Promise<VaultData> {
  const [stored, raw] = await Promise.all([readStored(), sessionKey()]);
  if (!stored || !raw) throw new Error("Vault locked.");
  return decrypt(raw, stored.iv, stored.data);
}

export async function writeVault(data: VaultData): Promise<void> {
  const [stored, raw] = await Promise.all([readStored(), sessionKey()]);
  if (!stored || !raw) throw new Error("Vault locked.");
  await store(raw, stored.salt, stored.iterations, data);
}

/** Re-encrypts everything with a new salt and a key derived from the new password. */
export async function changePassword(current: string, next: string, iterations = PBKDF2_ITERATIONS): Promise<void> {
  checkPassword(next);
  if (!(await unlock(current))) throw new Error("Current password is wrong.");
  const data = await readVault();
  const salt = randomBytes(16);
  const raw = await deriveRawKey(next, salt, iterations);
  await store(raw, toBase64(salt), iterations, data);
  await browser.storage.session.set({ [SESSION_KEY]: toBase64(raw) });
}

/** Forgotten password: the only way out is to erase everything. */
export async function resetVault(): Promise<void> {
  await browser.storage.local.clear();
  await browser.storage.session.clear();
}
