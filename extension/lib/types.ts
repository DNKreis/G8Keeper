/** A G8Keeper instance: where to knock, in which order, and what to probe afterwards. */
export interface Instance {
  id: string;
  name: string;
  /** Marker colour in the popup (`#rrggbb`). */
  color: string;
  /** G8Keeper origin, e.g. `https://gate.example.com` (no path). */
  baseUrl: string;
  /** Sequence segments, in order (3 to 5, each starts with `/`). */
  paths: string[];
  /** Wait between two knocks, in milliseconds. */
  delayMs: number;
  /** Protected resource to probe; empty = no probe. */
  probeUrl: string;
}

/** Non-secret settings: stored in clear, readable even when locked. */
export interface Settings {
  /** Automatic lock after this much inactivity. */
  autoLockMinutes: number;
  /** Periodic background probe. */
  periodicProbe: boolean;
  probeIntervalMinutes: number;
  probeTimeoutMs: number;
}

export const DEFAULT_SETTINGS: Settings = {
  autoLockMinutes: 60,
  periodicProbe: false,
  probeIntervalMinutes: 5,
  probeTimeoutMs: 3000,
};

/** Encrypted vault content. */
export interface VaultData {
  instances: Instance[];
}

export type KnockState =
  | { status: "running"; step: number; total: number }
  | { status: "success"; at: number }
  | { status: "error"; message: string; at: number };

/** Duration decision pending on the server, read from the `/success` page. */
export interface DecisionState {
  decisionId: string;
  durations: string[];
  /** Timestamp (ms) after which the server will have applied the default duration. */
  expiresAt: number;
  /** `sending` while sending, then the confirmed duration or the error. */
  chosen?: string;
  sending?: boolean;
  error?: string;
}

export type ProbeStatus = "up" | "down" | "unknown";

export interface ProbeState {
  status: ProbeStatus;
  at: number;
  detail?: string;
}

/** State shown for an instance (session storage, cleared on lock). */
export interface InstanceRuntime {
  knock?: KnockState;
  decision?: DecisionState;
  probe?: ProbeState;
}
