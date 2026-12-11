export type Mode = 'home' | 'table' | 'hand' | 'phone-table' | 'spectator';

export interface PendingRequest {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: number;
}

export interface OpenWaiter {
  resolve: () => void;
  reject: (error: Error) => void;
}

/** Waiting for a host decision: this client is unbound and must not hold cards. */
export interface WaitingSeat {
  code: string;
  seatId: number;
}

/** Transport/connection failures: the credential stays valid and is retried. */
export class TransportError extends Error {}

/** The server answered with a machine code; only definitive codes may drop a credential. */
export class ServerError extends Error {
  readonly code: string | null;

  constructor(message: string, code: string | null) {
    super(message);
    this.name = 'ServerError';
    this.code = code;
  }
}

/** Only these codes prove a stored credential is dead; anything else keeps it. */
export const DEFINITIVE_CODES: Record<string, true> = {
  INVALID_CREDENTIAL: true,
  ROOM_NOT_FOUND: true,
};

/** `Connection.supersede()` in server/index.ts closes a superseded socket with this code. */
export const SUPERSEDED_CLOSE_CODE = 4000;

export const REQUEST_TIMEOUT_MS = 15000;
export const RESUME_TIMEOUT_MS = 10000;
export const OPEN_TIMEOUT_MS = 8000;
export const RECONNECT_BASE_MS = 500;
export const RECONNECT_MAX_MS = 10000;

let idSeed = 0;

export function newId(): string {
  const cryptoRef = globalThis.crypto;
  if (cryptoRef && typeof cryptoRef.randomUUID === 'function') return cryptoRef.randomUUID();
  idSeed += 1;
  return `c${Date.now().toString(36)}${idSeed.toString(36)}`;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function isLoopbackHost(host: string): boolean {
  const value = host.toLowerCase();
  return (
    value === 'localhost' ||
    value === '127.0.0.1' ||
    value === '::1' ||
    value === '[::1]' ||
    value.endsWith('.localhost')
  );
}

export function isBidValue(value: number): value is 0 | 1 | 2 | 3 {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export function reconnectDelay(attempt: number): number {
  const base = Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS);
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

export function resolveWsUrl(): string {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}/ws`;
}
