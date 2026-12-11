import type { Ref } from 'vue';
import type { ClientMessage, ClientMessageType, ClientPayload } from '../../shared/protocol';
import { createHeartbeat } from '../connectionHeartbeat';
import {
  OPEN_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
  TransportError,
  newId,
  reconnectDelay,
  resolveWsUrl,
  type OpenWaiter,
  type PendingRequest,
} from './helpers';

export interface SocketTransportOptions {
  connected: Ref<boolean>;
  busy: Ref<boolean>;
  hasSession: () => boolean;
  onOpen: (ws: WebSocket) => void;
  onMessage: (raw: unknown) => void;
  onClose: (code: number) => void;
  onOnlineResume: () => void;
}

/**
 * Owns the WebSocket connection, heartbeat liveness, pending request map, and reconnect timers
 * for `useGame` while delegating session state and protocol dispatch back to the controller.
 */
export function createSocketTransport(options: SocketTransportOptions) {
  const { connected, busy } = options;

  let socket: WebSocket | null = null;
  let socketOpen = false;
  let resumedSocket: WebSocket | null = null;
  let disposed = false;
  let reconnectTimer: number | null = null;
  let reconnectAttempts = 0;
  let openWaiters: OpenWaiter[] = [];
  const pending = new Map<string, PendingRequest>();
  let workflowBusy = false;

  const heartbeat = createHeartbeat({
    send: (id) => sendMessage({ id, type: 'ping', payload: {} }),
    stale: () => {
      if (disposed) return;
      closeSocket();
      if (options.hasSession()) scheduleReconnect();
    },
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id),
  });

  function syncBusy(): void {
    busy.value = workflowBusy || pending.size > 0;
  }

  function setWorkflowBusy(active: boolean): void {
    workflowBusy = active;
    syncBusy();
  }

  function clearReconnectTimer(): void {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function settle(id: string, failure: Error | null): void {
    const entry = pending.get(id);
    if (!entry) return;
    window.clearTimeout(entry.timer);
    pending.delete(id);
    syncBusy();
    if (failure) entry.reject(failure);
    else entry.resolve();
  }

  function failPending(message: string): void {
    if (pending.size === 0) return;
    const entries = [...pending.values()];
    pending.clear();
    syncBusy();
    for (const entry of entries) {
      window.clearTimeout(entry.timer);
      entry.reject(new TransportError(message));
    }
  }

  function flushOpenWaiters(): void {
    const waiters = openWaiters;
    openWaiters = [];
    for (const waiter of waiters) waiter.resolve();
  }

  function failOpenWaiters(failure: Error): void {
    const waiters = openWaiters;
    openWaiters = [];
    for (const waiter of waiters) waiter.reject(failure);
  }

  function scheduleReconnect(): void {
    if (disposed || reconnectTimer !== null || !options.hasSession()) return;
    const delay = reconnectDelay(reconnectAttempts);
    reconnectAttempts += 1;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      if (disposed || !options.hasSession()) return;
      ensureSocket();
    }, delay);
  }

  function ensureSocket(): WebSocket | null {
    if (
      socket &&
      (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
    )
      return socket;
    if (typeof WebSocket === 'undefined') return null;
    let ws: WebSocket;
    try {
      ws = new WebSocket(resolveWsUrl());
    } catch {
      scheduleReconnect();
      return null;
    }
    socket = ws;
    ws.addEventListener('open', () => {
      if (socket !== ws) {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        return;
      }
      socketOpen = true;
      connected.value = true;
      heartbeat.start();
      reconnectAttempts = 0;
      flushOpenWaiters();
      options.onOpen(ws);
    });
    ws.addEventListener('message', (event: MessageEvent) => {
      if (socket !== ws) return;
      options.onMessage(event.data);
    });
    ws.addEventListener('close', (event: CloseEvent) => {
      if (socket !== ws) return;
      socket = null;
      socketOpen = false;
      connected.value = false;
      heartbeat.stop();
      options.onClose(event.code);
      failPending('连接已断开，请重试');
      failOpenWaiters(new TransportError('连接已断开，请重试'));
      if (!disposed && options.hasSession()) scheduleReconnect();
    });
    ws.addEventListener('error', () => {
      /* a failed connection always closes right after; handled there */
    });
    return ws;
  }

  /** Detach this tab's socket without creating a new one. */
  function closeSocket(): void {
    heartbeat.stop();
    clearReconnectTimer();
    const ws = socket;
    socket = null;
    socketOpen = false;
    resumedSocket = null;
    connected.value = false;
    failPending('连接已中断');
    failOpenWaiters(new TransportError('连接已中断'));
    if (ws) {
      try {
        ws.close(1000, 'closed');
      } catch {
        /* ignore */
      }
    }
  }

  function waitForOpen(timeoutMs = OPEN_TIMEOUT_MS): Promise<void> {
    if (socketOpen) return Promise.resolve();
    ensureSocket();
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        openWaiters = openWaiters.filter((waiter) => waiter.resolve !== resolve);
        reject(new TransportError('无法连接服务器，请检查网络'));
      }, timeoutMs);
      const waiter: OpenWaiter = {
        resolve: () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve();
        },
        reject: (failure: Error) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          reject(failure);
        },
      };
      openWaiters.push(waiter);
    });
  }

  function sendMessage(message: ClientMessage): boolean {
    const ws = socket;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  async function request(
    type: ClientMessageType,
    payload: ClientPayload,
    timeoutMs = REQUEST_TIMEOUT_MS,
    id?: string,
  ): Promise<void> {
    if (disposed) throw new TransportError('会话已关闭');
    await waitForOpen();
    if (disposed) throw new TransportError('会话已关闭');
    const requestId = id ?? newId();
    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => settle(requestId, new TransportError('请求超时，请重试')),
        timeoutMs,
      );
      pending.set(requestId, { resolve, reject, timer });
      syncBusy();
      if (!sendMessage({ id: requestId, type, payload })) {
        settle(requestId, new TransportError('连接已断开，请重试'));
      }
    });
  }

  function handleOnline(): void {
    if (disposed || !options.hasSession()) return;
    clearReconnectTimer();
    reconnectAttempts = 0;
    ensureSocket();
    if (socketOpen) {
      heartbeat.pulse();
      options.onOnlineResume();
    }
  }

  function handleForeground(): void {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      heartbeat.stop();
      return;
    }
    if (disposed || !options.hasSession()) return;
    // A nominally OPEN socket can be stale after sleep. Request an authenticated snapshot
    // and restart liveness checks; a timeout preserves the credential and reconnects.
    if (socketOpen) heartbeat.start();
    handleOnline();
  }

  function reconnectNow(): void {
    if (disposed || !options.hasSession()) return;
    closeSocket();
    ensureSocket();
  }

  function bindListeners(): void {
    window.addEventListener('online', handleOnline);
    window.addEventListener('pageshow', handleForeground);
    if (typeof document !== 'undefined')
      document.addEventListener('visibilitychange', handleForeground);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    heartbeat.stop();
    clearReconnectTimer();
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('pageshow', handleForeground);
    if (typeof document !== 'undefined')
      document.removeEventListener('visibilitychange', handleForeground);
    failPending('连接已关闭');
    failOpenWaiters(new TransportError('连接已关闭'));
    const ws = socket;
    socket = null;
    socketOpen = false;
    connected.value = false;
    if (ws) {
      try {
        ws.close(1000, 'closed');
      } catch {
        /* ignore */
      }
    }
  }

  return {
    ensureSocket,
    closeSocket,
    waitForOpen,
    request,
    settle,
    scheduleReconnect,
    clearReconnectTimer,
    reconnectNow,
    bindListeners,
    dispose,
    setWorkflowBusy,
    hasPending: (id: string) => pending.has(id),
    pong: (id: string) => heartbeat.pong(id),
    isDisposed: () => disposed,
    isSocketOpen: () => socketOpen,
    getSocket: () => socket,
    isResumedSocket: (ws: WebSocket | null) => ws !== null && resumedSocket === ws,
    markSocketResumed: (ws: WebSocket | null) => {
      resumedSocket = ws;
    },
  };
}
