import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import {
  clamp01,
  isBidValue,
  isLoopbackHost,
  RECONNECT_BASE_MS,
  RECONNECT_MAX_MS,
  reconnectDelay,
  resolveWsUrl,
  trimTrailingSlash,
} from '../src/game/helpers';
import { buildInviteUrl, resolveMode } from '../src/game/urlState';
import type { Credential } from '../src/sessionStore';

function withMockLocation(t: TestContext, url: string): void {
  const globals = globalThis as Record<string, unknown>;
  const hadLocation = 'location' in globals;
  const original = globals.location;
  globals.location = new URL(url);
  t.after(() => {
    if (hadLocation) globals.location = original;
    else delete globals.location;
  });
}

test('clamp01 clamps out-of-range numbers and non-finite values', () => {
  assert.equal(clamp01(-0.5), 0);
  assert.equal(clamp01(0), 0);
  assert.equal(clamp01(0.42), 0.42);
  assert.equal(clamp01(1), 1);
  assert.equal(clamp01(1.8), 1);
  assert.equal(clamp01(Number.NaN), 0);
  assert.equal(clamp01(Number.POSITIVE_INFINITY), 0);
  assert.equal(clamp01(Number.NEGATIVE_INFINITY), 0);
});

test('isBidValue accepts only 0, 1, 2, 3', () => {
  for (const valid of [0, 1, 2, 3]) {
    assert.equal(isBidValue(valid), true);
  }
  for (const invalid of [-1, 4, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(isBidValue(invalid), false);
  }
});

test('trimTrailingSlash strips one or more trailing slashes only', () => {
  assert.equal(trimTrailingSlash('http://localhost:3000/'), 'http://localhost:3000');
  assert.equal(trimTrailingSlash('http://localhost:3000///'), 'http://localhost:3000');
  assert.equal(trimTrailingSlash('http://localhost:3000/room/'), 'http://localhost:3000/room');
  assert.equal(trimTrailingSlash('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(trimTrailingSlash(''), '');
});

test('reconnectDelay uses exponential backoff capped at RECONNECT_MAX_MS with +/-20% jitter', () => {
  const origRandom = Math.random;
  try {
    Math.random = () => 0;
    assert.equal(reconnectDelay(0), Math.round(RECONNECT_BASE_MS * 0.8));
    assert.equal(reconnectDelay(1), Math.round(RECONNECT_BASE_MS * 2 * 0.8));
    assert.equal(reconnectDelay(10), Math.round(RECONNECT_MAX_MS * 0.8));

    Math.random = () => 1;
    assert.equal(reconnectDelay(0), Math.round(RECONNECT_BASE_MS * 1.2));
    assert.equal(reconnectDelay(2), Math.round(RECONNECT_BASE_MS * 4 * 1.2));
    assert.equal(reconnectDelay(10), Math.round(RECONNECT_MAX_MS * 1.2));
  } finally {
    Math.random = origRandom;
  }
});

test('isLoopbackHost recognizes IPv4/IPv6/localhost variants and rejects LAN/public hosts', () => {
  for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '::1', '[::1]', 'app.localhost']) {
    assert.equal(isLoopbackHost(host), true, `expected loopback: ${host}`);
  }
  for (const host of ['192.168.1.25', '10.0.0.1', 'example.com', 'localhost.example.com', '']) {
    assert.equal(isLoopbackHost(host), false, `expected non-loopback: ${host}`);
  }
});

test('resolveWsUrl converts http->ws and https->wss using location.host', (t) => {
  withMockLocation(t, 'http://192.168.1.5:3000/?room=ABCD');
  assert.equal(resolveWsUrl(), 'ws://192.168.1.5:3000/ws');

  withMockLocation(t, 'https://table.example.com/play');
  assert.equal(resolveWsUrl(), 'wss://table.example.com/ws');
});

test('resolveMode prioritizes authenticated session role/roomMode and falls back to URL intent', (t) => {
  const base: Credential = {
    code: 'ABCD',
    token: 'tok',
    role: 'player',
    seatId: 0,
    roomMode: 'tablet',
  };

  withMockLocation(t, 'http://127.0.0.1:3000/');
  assert.equal(resolveMode({ ...base, role: 'spectator', seatId: null }), 'spectator');
  assert.equal(resolveMode({ ...base, role: 'table', seatId: null }), 'table');
  assert.equal(resolveMode({ ...base, role: 'player', roomMode: 'phone' }), 'phone-table');
  assert.equal(resolveMode({ ...base, role: 'player', roomMode: 'tablet' }), 'hand');

  // Pre-session URL intent fallback when session is null.
  withMockLocation(t, 'http://127.0.0.1:3000/?room=ABCD&seat=2');
  assert.equal(resolveMode(null), 'hand');

  withMockLocation(t, 'http://127.0.0.1:3000/?room=ABCD');
  assert.equal(resolveMode(null), 'hand');

  withMockLocation(t, 'http://127.0.0.1:3000/?room=ABCD&view=spectator');
  assert.equal(resolveMode(null), 'home');

  withMockLocation(t, 'http://127.0.0.1:3000/?room=ABCD&view=table');
  assert.equal(resolveMode(null), 'home');

  withMockLocation(t, 'http://127.0.0.1:3000/');
  assert.equal(resolveMode(null), 'home');
});

test('buildInviteUrl formats seat links, spectator links, and trims trailing slashes', (t) => {
  withMockLocation(t, 'http://127.0.0.1:3000/');

  assert.equal(
    buildInviteUrl('http://192.168.1.8:3000/', 'ABCD', 0),
    'http://192.168.1.8:3000/?room=ABCD&seat=0',
  );
  assert.equal(
    buildInviteUrl('http://192.168.1.8:3000///', 'ABCD', 2),
    'http://192.168.1.8:3000/?room=ABCD&seat=2',
  );
  assert.equal(
    buildInviteUrl('http://192.168.1.8:3000/', 'ABCD', null),
    'http://192.168.1.8:3000/?room=ABCD&view=spectator',
  );
  assert.equal(
    buildInviteUrl('', 'WXYZ', 1),
    'http://127.0.0.1:3000/?room=WXYZ&seat=1',
  );
});
