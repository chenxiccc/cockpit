/**
 * Stream Subscribers — per-session routing for cross-device streaming sync.
 *
 * 对标 claudecodeui 的 attachConnection 和 yepanywhere 的 Process listener Set —
 * stream-chunk 消息只发给显式订阅了特定 session 的客户端，而非全量广播。
 *
 * Also maintains a ring buffer of recent events per session for replay to
 * late-joining clients (对标 claudecodeui 的 replayEvents 和 yepanywhere 的
 * getMessageHistory).
 *
 * Key: "cwd:sessionId", Value: Set of WebSocket connections subscribed to that session's stream.
 * Pinned to globalThis for the same reason as globalStateClients (Next.js HMR dual-module).
 *
 * Extracted from wsServer.ts to avoid circular dependency with globalStateHandler.ts.
 */
import { WebSocket } from 'ws';

const MAX_REPLAY = 200;

const g_ws = globalThis as unknown as {
  __cockpitStreamSubscribers?: Map<string, Set<WebSocket>>;
  __cockpitReplayBuffers?: Map<string, Record<string, unknown>[]>;
};

const streamSubscribers: Map<string, Set<WebSocket>> = g_ws.__cockpitStreamSubscribers
  ?? (g_ws.__cockpitStreamSubscribers = new Map<string, Set<WebSocket>>());

const replayBuffers: Map<string, Record<string, unknown>[]> = g_ws.__cockpitReplayBuffers
  ?? (g_ws.__cockpitReplayBuffers = new Map<string, Record<string, unknown>[]>());

/** 构建 session 订阅键（session key for subscription routing） */
function sessionKey(cwd: string, sessionId: string): string {
  return `${cwd}:${sessionId}`;
}

/** 订阅某个 session 的流式消息（subscribe a WebSocket to a session's stream） */
export function subscribeStream(cwd: string, sessionId: string, ws: WebSocket): void {
  const key = sessionKey(cwd, sessionId);
  if (!streamSubscribers.has(key)) {
    streamSubscribers.set(key, new Set());
  }
  streamSubscribers.get(key)!.add(ws);
}

/** 取消订阅某个 session 的流式消息（unsubscribe a WebSocket from a session's stream） */
export function unsubscribeStream(cwd: string, sessionId: string, ws: WebSocket): void {
  const key = sessionKey(cwd, sessionId);
  const subs = streamSubscribers.get(key);
  if (!subs) return;
  subs.delete(ws);
  if (subs.size === 0) streamSubscribers.delete(key);
}

/** 从所有订阅中移除该 WebSocket（clean up all subscriptions for a disconnected socket） */
export function removeFromAllSubscriptions(ws: WebSocket): void {
  for (const [key, subs] of streamSubscribers) {
    subs.delete(ws);
    if (subs.size === 0) streamSubscribers.delete(key);
  }
}

/** 向指定 session 的环形缓冲区追加一条事件（push an event to the session's replay buffer） */
export function pushReplay(cwd: string, sessionId: string, streamEvent: Record<string, unknown>): void {
  const key = sessionKey(cwd, sessionId);
  if (!replayBuffers.has(key)) {
    replayBuffers.set(key, []);
  }
  const buf = replayBuffers.get(key)!;
  buf.push(streamEvent);
  if (buf.length > MAX_REPLAY) buf.shift();
}

/** 获取指定 session 的环形缓冲区副本（get a snapshot of the session's replay buffer） */
export function getReplay(cwd: string, sessionId: string): Record<string, unknown>[] {
  const key = sessionKey(cwd, sessionId);
  const buf = replayBuffers.get(key);
  return buf ? [...buf] : [];
}

/** 只向订阅了指定 session 的客户端广播流消息（broadcast a stream-chunk only to subscribers） */
export function broadcastToStream(
  cwd: string,
  sessionId: string,
  msg: Record<string, unknown>
): void {
  const key = sessionKey(cwd, sessionId);
  const subs = streamSubscribers.get(key);
  if (!subs || subs.size === 0) return;
  const data = JSON.stringify(msg);
  for (const ws of subs) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(data);
    }
  }
}