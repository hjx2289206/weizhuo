import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { WebSocket } from 'ws';
import type { RoomMode, ServerMessage } from '../shared/protocol';

async function freePort(): Promise<number> {
  const reservation = createServer();
  const listening = once(reservation, 'listening');
  reservation.listen(0, '127.0.0.1');
  await listening;
  const address = reservation.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  return address.port;
}

test('The production WebSocket create route rejects Paodekuai in both modes and still accepts a public game', { timeout: 10_000 }, async t => {
  const port = await freePort();
  const noModels = await mkdtemp(join(tmpdir(), 'weizhuo-create-test-'));
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--production'], {
    env: { ...process.env, PORT: String(port), AI_MODEL_DIR: noModels, AI_PYTHON: join(noModels, 'python'), BOARD_AI_DIR: noModels },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const lines = createInterface({ input: child.stdout });
  let socket: WebSocket | undefined;
  t.after(async () => {
    socket?.terminate();
    lines.close();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGKILL');
      await exited;
    }
    await rm(noModels, { recursive: true, force: true });
  });
  let listening = false;
  for await (const line of lines) {
    if (line.includes(`http://localhost:${port}`)) {
      listening = true;
      break;
    }
  }
  assert.ok(listening, stderr || 'server exited before listening');
  socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const ws = socket;
  await once(ws, 'open');
  async function create(game: string, roomMode: RoomMode): Promise<ServerMessage> {
    const response = once(ws, 'message', { signal: t.signal });
    ws.send(JSON.stringify({ type: 'create', payload: { game, roomMode, name: '测试' }, id: roomMode + game }));
    const [raw] = await response;
    return JSON.parse(String(raw)) as ServerMessage;
  }
  for (const mode of ['phone', 'tablet'] as const) {
    assert.deepEqual(await create('paodekuai', mode), {
      type: 'error', id: mode + 'paodekuai', message: '未知的游戏类型',
    });
  }
  const publicRoom = await create('doudizhu', 'phone');
  assert.equal(publicRoom.type, 'session');
  assert.equal(publicRoom.game, 'doudizhu');
});
