/**
 * useLiveStream — 跨设备实时流同步 hook（cross-device live streaming sync hook）
 *
 * 订阅 WebSocket 上的 stream-chunk 消息，实时更新聊天消息列表。
 * 对标 claudecodeui 的 chat.subscribe + replayEvents 和 yepanywhere 的 createSessionSubscription。
 *
 * Subscribes to stream-chunk messages over WebSocket, updating the chat message
 * list in real time. Mirrors the event handling from useChatStream.ts to keep
 * text-delta accumulation, tool-call injection, and result finalization consistent.
 */
import { useCallback, useRef, useEffect } from 'react';
import { useWebSocket } from '@cockpit/shared-ui';
import type { ChatMessage } from './types';

interface UseLiveStreamOptions {
  /** 当前会话 ID — 用于过滤目标 session（sessionId for filtering target session） */
  sessionId: string | null;
  /** 工作目录 — 用于过滤目标项目（cwd for filtering target project） */
  cwd: string | undefined;
  /** 当前客户端是否正在通过 SSE 直接接收流（whether the current client is receiving via SSE） */
  isSseActive: boolean;
  /** 当前消息列表（current message list） */
  messages: ChatMessage[];
  /** 更新消息列表（setter for message list） */
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  /** 当 sessionId 首次确定时的回调（callback when sessionId is first resolved） */
  onSessionId: (sid: string) => void;
}

/** 流式增量缓冲区（stream delta buffer）, 复用 50ms 合并策略（same 50ms throttle as useChatStream） */
interface StreamBuffer {
  messageId: string;
  text: string;
}

export function useLiveStream({
  sessionId,
  cwd,
  isSseActive,
  messages,
  setMessages,
  onSessionId,
}: UseLiveStreamOptions): void {
  // ── 流式文本 buffer ──
  const streamBufferRef = useRef<StreamBuffer | null>(null);
  const streamFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 已处理的 seq 集合，用于去重（重放事件和实时事件可能重叠）
  // （seen seq set for dedup — replay events may overlap with real-time events）
  const seenSeqRef = useRef<Set<number>>(new Set());

  // 保持 messages 的最新引用，供 onOpen 回调使用（keep latest messages ref for onOpen callback）
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const flushStreamBuffer = useCallback(() => {
    const buffer = streamBufferRef.current;
    if (buffer && buffer.text) {
      const { messageId, text } = buffer;
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === messageId
            ? { ...msg, content: (msg.content || '') + text }
            : msg,
        ),
      );
      streamBufferRef.current = { messageId, text: '' };
    }
    streamFlushTimerRef.current = null;
  }, [setMessages]);

  // ── WebSocket 连接建立后发送订阅消息 ──
  const handleOpen = useCallback(
    (ws: WebSocket) => {
      if (!sessionId || !cwd) return;
      // 重置去重集合（reset dedup set on new connection）
      seenSeqRef.current = new Set();
      // 发送订阅消息，请求历史重放（对标 claudecodeui 的 chat.subscribe + replayEvents）
      // （send subscribe message to request replay of historical events）
      ws.send(
        JSON.stringify({
          type: 'subscribe-stream',
          cwd,
          sessionId,
        }),
      );
    },
    [sessionId, cwd],
  );

  // ── 处理 stream-chunk 消息 ──
  // useWebSocket 内部使用 onMessageRef 模式，不存在闭包陈旧问题
  // （useWebSocket uses onMessageRef pattern internally, no stale closure issue）
  useWebSocket({
    url: '/ws/global-state',
    enabled: !isSseActive && !!sessionId && !!cwd,
    onOpen: handleOpen,
    onMessage: (raw) => {
      const msg = raw as {
        type: string;
        cwd?: string;
        sessionId?: string;
        seq?: number;
        event?: Record<string, unknown>;
      };
      if (msg.type !== 'stream-chunk') return;
      if (msg.cwd !== cwd || msg.sessionId !== sessionId) return;

      // 去重：seq 已处理过的跳过（dedup: skip already-processed seq）
      if (typeof msg.seq === 'number') {
        if (seenSeqRef.current.has(msg.seq)) return;
        seenSeqRef.current.add(msg.seq);
      }

      const event = msg.event;
      if (!event) return;

      // ── system / init：session_id 初始化 ──
      if (event.type === 'system' && (event as { subtype?: string }).subtype === 'init') {
        const sessionId = (event as { session_id?: string }).session_id;
        if (sessionId) onSessionId(sessionId);
        return;
      }

      // ── stream_end：流结束 ──
      if (event.type === 'stream_end') {
        if (streamFlushTimerRef.current) {
          clearTimeout(streamFlushTimerRef.current);
          streamFlushTimerRef.current = null;
        }
        flushStreamBuffer();
        setMessages((prev) =>
          prev.map((msg) =>
            msg.isStreaming ? { ...msg, isStreaming: false } : msg,
          ),
        );
        return;
      }

      // ── error：错误处理 ──
      if (event.type === 'error') {
        const errorText = String((event as { error?: string }).error || '');
        setMessages((prev) =>
          prev.map((msg) =>
            msg.isStreaming
              ? { ...msg, content: errorText || 'An error occurred', isStreaming: false }
              : msg,
          ),
        );
        return;
      }

      // ── stream_event：流式文本增量 ──
      // 事件结构：{ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '...' } } }
      if (event.type === 'stream_event') {
        const streamEvent = event.event as
          | { type?: string; delta?: { type?: string; text?: string } }
          | undefined;
        if (
          streamEvent?.type === 'content_block_delta' &&
          streamEvent.delta?.type === 'text_delta'
        ) {
          const deltaText = streamEvent.delta.text || '';

          // 使用 messagesRef 获取最新消息列表（use latest messages from ref）
          const currentMessages = messagesRef.current;
          const lastAssistant =
            currentMessages.length > 0
              ? currentMessages[currentMessages.length - 1]
              : null;

          if (lastAssistant && lastAssistant.role === 'assistant') {
            if (lastAssistant.isStreaming) {
              // 追加到现有 streaming 消息（append to existing streaming message）
              const messageId = lastAssistant.id;
              if (
                !streamBufferRef.current ||
                streamBufferRef.current.messageId !== messageId
              ) {
                streamBufferRef.current = { messageId, text: deltaText };
              } else {
                streamBufferRef.current.text += deltaText;
              }
              if (!streamFlushTimerRef.current) {
                streamFlushTimerRef.current = setTimeout(flushStreamBuffer, 50);
              }
            } else {
              // 修复：磁盘历史中的 assistant 消息（isStreaming: false），
              // 流尚未结束 — 原地转为 streaming 而非创建新消息，避免重复。
              // （Fix: disk-loaded assistant message with isStreaming: false —
              //   convert it in-place to streaming instead of creating a duplicate.）
              setMessages((prev) =>
                prev.map((msg, i) =>
                  i === prev.length - 1
                    ? {
                        ...msg,
                        isStreaming: true,
                        content: (msg.content || '') + deltaText,
                      }
                    : msg,
                ),
              );
            }
          } else {
            // 创建新的 assistant 占位消息（create new assistant placeholder message）
            const newAssistantId = `assistant-${Date.now()}`;
            setMessages((prev) => [
              ...prev,
              {
                id: newAssistantId,
                role: 'assistant' as const,
                content: deltaText,
                toolCalls: [],
                isStreaming: true,
              },
            ]);
          }
        }
        return;
      }

      // ── assistant：工具调用 ──
      // 事件结构：{ type: 'assistant', message: { content: [{ type: 'tool_use', name: '...', id: '...', input: {...} }] } }
      if (event.type === 'assistant') {
        const message = event.message as
          | { content?: Array<{ type?: string; name?: string; id?: string; input?: Record<string, unknown> }> }
          | undefined;
        if (message?.content) {
          for (const block of message.content) {
            if (block.type === 'tool_use' && block.name) {
              const toolCall = {
                id: (block.id as string) || `tool-${Date.now()}`,
                name: block.name,
                input: block.input || {},
                isLoading: true,
              };
              setMessages((prev) => {
                const lastMsg = prev[prev.length - 1];
                if (!lastMsg || lastMsg.role !== 'assistant') return prev;
                const exists = lastMsg.toolCalls?.some(
                  (tc) => tc.id === toolCall.id,
                );
                if (exists) return prev;
                return [
                  ...prev.slice(0, -1),
                  {
                    ...lastMsg,
                    toolCalls: [...(lastMsg.toolCalls || []), toolCall],
                  },
                ];
              });
            }
          }
        }
        return;
      }

      // ── user：工具结果 ──
      // 事件结构：{ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: '...', content: '...' }] } }
      if (event.type === 'user') {
        const message = event.message as
          | { content?: Array<{ type?: string; tool_use_id?: string; content?: unknown }> }
          | undefined;
        if (message?.content) {
          for (const block of message.content) {
            if (block.type === 'tool_result' && block.tool_use_id) {
              const result =
                typeof block.content === 'string'
                  ? block.content
                  : JSON.stringify(block.content);
              setMessages((prev) => {
                const lastMsg = prev[prev.length - 1];
                if (!lastMsg || lastMsg.role !== 'assistant') return prev;
                return [
                  ...prev.slice(0, -1),
                  {
                    ...lastMsg,
                    toolCalls: lastMsg.toolCalls?.map((tc) =>
                      tc.id === block.tool_use_id
                        ? { ...tc, result, isLoading: false }
                        : tc,
                    ),
                  },
                ];
              });
            }
          }
        }
        return;
      }

      // ── result：流完成 ──
      if (event.type === 'result') {
        if (streamFlushTimerRef.current) {
          clearTimeout(streamFlushTimerRef.current);
          streamFlushTimerRef.current = null;
        }
        flushStreamBuffer();
        setMessages((prev) =>
          prev.map((msg) =>
            msg.isStreaming
              ? {
                  ...msg,
                  isStreaming: false,
                  toolCalls: msg.toolCalls?.map((tc) => ({
                    ...tc,
                    isLoading: false,
                  })),
                }
              : msg,
          ),
        );
        return;
      }
    },
  });

  // ── 组件卸载时清理（cleanup on unmount）──
  // 发送 unsubscribe-stream 并 flush buffer
  useEffect(() => {
    return () => {
      if (streamFlushTimerRef.current) {
        clearTimeout(streamFlushTimerRef.current);
        flushStreamBuffer();
      }
    };
  }, [flushStreamBuffer]);
}