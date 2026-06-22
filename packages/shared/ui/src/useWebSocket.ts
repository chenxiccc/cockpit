import { useEffect, useRef } from 'react';
// Shared backoff schedule — keeps client reconnect curve in sync with the server.
import { wsReconnectDelayMs } from '@cockpit/effect-core';

interface UseWebSocketOptions {
  /** WebSocket URL path, e.g. '/ws/watch?cwd=...' */
  url: string;
  /** Callback for incoming business messages (excludes ping) */
  onMessage: (data: unknown) => void;
  /** Whether enabled, defaults to true */
  enabled?: boolean;
  /** 连接建立后回调（包括重连），传入 raw WebSocket 用于发送消息 */
  onOpen?: (ws: WebSocket) => void;
}

/* ---------- per-URL connection sharing ---------- */

type Listener = (data: unknown) => void;
type OnOpenCallback = (ws: WebSocket) => void;

interface SharedConnection {
  ws: WebSocket | null;
  listeners: Set<Listener>;
  onOpenCallbacks: Set<OnOpenCallback>;
  retryCount: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
  connect: () => void;
  destroy: () => void;
}

const connections = new Map<string, SharedConnection>();

function getOrCreateConnection(url: string): SharedConnection {
  const existing = connections.get(url);
  if (existing) return existing;

  const conn: SharedConnection = {
    ws: null,
    listeners: new Set(),
    onOpenCallbacks: new Set(),
    retryCount: 0,
    retryTimer: null,

    connect() {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}${url}`;
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        conn.retryCount = 0;
        // 通知所有 onOpen 回调（notify all onOpen callbacks, including after reconnect）
        conn.onOpenCallbacks.forEach(cb => {
          try { cb(ws); } catch { /* ignore */ }
        });
      };

      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === 'ping') return;
          conn.listeners.forEach(listener => listener(msg));
        } catch {
          // Ignore parse errors
        }
      };

      ws.onclose = () => {
        if (conn.listeners.size === 0) return; // No subscribers left, skip reconnect
        const delay = wsReconnectDelayMs(conn.retryCount);
        conn.retryCount++;
        conn.retryTimer = setTimeout(() => conn.connect(), delay);
      };

      ws.onerror = () => {
        // onclose will fire immediately after
      };

      conn.ws = ws;
    },

    destroy() {
      if (conn.retryTimer) clearTimeout(conn.retryTimer);
      if (conn.ws) conn.ws.close();
      conn.ws = null;
      connections.delete(url);
    },
  };

  connections.set(url, conn);
  conn.connect();
  return conn;
}

/* ---------- hook ---------- */

/**
 * WebSocket hook wrapping connection, auto-reconnect (exponential backoff), and heartbeat handling.
 * Multiple calls with the same URL share a single WebSocket connection.
 */
export function useWebSocket({ url, onMessage, enabled = true, onOpen }: UseWebSocketOptions): void {
  const onMessageRef = useRef(onMessage);
  useEffect(() => { onMessageRef.current = onMessage; });

  const onOpenRef = useRef(onOpen);
  useEffect(() => { onOpenRef.current = onOpen; });

  useEffect(() => {
    if (!enabled) return;

    const listener: Listener = (data) => onMessageRef.current(data);
    const conn = getOrCreateConnection(url);
    conn.listeners.add(listener);

    // 注册 onOpen 回调（register onOpen callback for subscription messages）
    const onOpenCb: OnOpenCallback = (ws) => {
      if (onOpenRef.current) {
        onOpenRef.current(ws);
      }
    };
    conn.onOpenCallbacks.add(onOpenCb);
    // 如果连接已建立，立即触发（if already connected, fire immediately）
    if (conn.ws && conn.ws.readyState === WebSocket.OPEN) {
      try { onOpenCb(conn.ws); } catch { /* ignore */ }
    }

    return () => {
      conn.listeners.delete(listener);
      conn.onOpenCallbacks.delete(onOpenCb);
      if (conn.listeners.size === 0) {
        conn.destroy();
      }
    };
  }, [url, enabled]);
}
