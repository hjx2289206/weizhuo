import { readIntent, type Credential } from '../sessionStore';
import { isLoopbackHost, trimTrailingSlash, type Mode } from './helpers';

/** Authenticated identity decides the screen; URL intent only covers pre-session and recovery. */
export function resolveMode(session: Credential | null): Mode {
  if (session) {
    return session.role === 'spectator'
      ? 'spectator'
      : session.role === 'table'
        ? 'table'
        : session.roomMode === 'phone'
          ? 'phone-table'
          : 'hand';
  }
  const intent = readIntent(new URLSearchParams(location.search));
  return intent.code && intent.view === null ? 'hand' : 'home';
}

export function syncUrl(session: Credential | null): void {
  try {
    const next = new URL(location.href);
    if (session) {
      next.searchParams.set('room', session.code);
      if (session.role !== 'player') {
        next.searchParams.set('view', session.role);
        next.searchParams.delete('seat');
      } else {
        next.searchParams.set('seat', String(session.seatId ?? ''));
        next.searchParams.delete('view');
      }
    }
    const target = `${next.pathname}${next.search}${next.hash}`;
    if (target !== `${location.pathname}${location.search}${location.hash}`)
      history.replaceState(null, '', target);
  } catch {
    /* navigation restrictions: URL update is cosmetic */
  }
}

export function clearUrlIntent(): void {
  try {
    const next = new URL(location.href);
    next.searchParams.delete('room');
    next.searchParams.delete('seat');
    next.searchParams.delete('view');
    const target = `${next.pathname}${next.search}${next.hash}`;
    if (target !== `${location.pathname}${location.search}${location.hash}`)
      history.replaceState(null, '', target);
  } catch {
    /* ignore */
  }
}

export async function fetchInviteBase(fallbackOrigin: string): Promise<string> {
  const fallback = trimTrailingSlash(fallbackOrigin);
  try {
    const response = await fetch('/api/network', { headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as { urls?: unknown } | null;
    const urls =
      data && Array.isArray(data.urls)
        ? data.urls.filter((url): url is string => typeof url === 'string' && url.length > 0)
        : [];
    if (isLoopbackHost(location.hostname)) {
      const lan = urls.find((url) => {
        try {
          return !isLoopbackHost(new URL(url).hostname);
        } catch {
          return false;
        }
      });
      return trimTrailingSlash(lan ?? fallback);
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function buildInviteUrl(inviteBase: string, roomCode: string, seat: number | null): string {
  const base = trimTrailingSlash(inviteBase || location.origin);
  const params = new URLSearchParams();
  if (roomCode) params.set('room', roomCode);
  if (seat === null) params.set('view', 'spectator');
  else params.set('seat', String(seat));
  return `${base}/?${params.toString()}`;
}
