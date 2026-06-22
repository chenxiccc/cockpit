'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * TooltipProvider — single global handler for every `data-tooltip` attribute
 * across the app.
 *
 * Mounted once at the root (above all panels) so the rendered popover lives
 * in `document.body` and `position: fixed` stays viewport-relative regardless
 * of any panel `transform: translateX(...)`.
 *
 * Components opt in two ways — both routes hit this single render path:
 *
 *   1. Add `data-tooltip="..."` directly to any element.
 *      (Cheap — no React state, no per-element listeners. Use this in
 *      large lists/trees where allocating a wrapper per row matters.)
 *
 *   2. Use `<Tooltip content="..."><Child/></Tooltip>` — the wrapper
 *      forwards `data-tooltip` to its child via `cloneElement`. Same
 *      ergonomics as before, no behavior change at call sites.
 *
 * 交互模式 / Interaction modes:
 *   - 桌面端 (pointer: fine) — mouseover/mousemove 触发，300ms 延迟
 *   - 触摸设备 (pointer: coarse) — touchstart 触发，无延迟，touchend 关闭
 *
 * Visual: brand-bordered popover with mono font. Single source of truth —
 * change once, the whole app updates.
 */

const SHOW_DELAY_MS = 300;

interface TooltipState {
  text: string;
  x: number;
  y: number;
}

function findTooltipText(target: EventTarget | null): string | null {
  let el = target as HTMLElement | null;
  while (el) {
    const t = el.dataset?.tooltip;
    if (t) return t;
    el = el.parentElement;
  }
  return null;
}

export function TooltipProvider() {
  const [tip, setTip] = useState<TooltipState | null>(null);
  const tipRef = useRef<TooltipState | null>(null);
  tipRef.current = tip;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [mounted, setMounted] = useState(false);

  // 触摸设备检测 — touch 设备上 tooltip 在 touchstart 触发
  // Touch device detection — show tooltip on touchstart for touch devices.
  // 每次事件处理时动态检测（而非静态缓存），以支持 DevTools 设备模拟切换。
  // Checked on every event (not statically cached) to support DevTools device emulation.
  const isTouchDevice = () => window.matchMedia('(pointer: coarse)').matches;

  // Avoid hydration mismatch — Portal target (document.body) only exists client-side.
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const cancelTimer = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const hide = () => {
      cancelTimer();
      if (tipRef.current) setTip(null);
    };

    // 桌面端：mouseover 延迟显示
    // Desktop: show on mouseover with delay
    const onOver = (e: MouseEvent) => {
      if (isTouchDevice()) return; // 触摸设备跳过 mouse 事件
      const text = findTooltipText(e.target);
      if (!text) {
        cancelTimer();
        if (tipRef.current) setTip(null);
        return;
      }
      if (tipRef.current && tipRef.current.text === text) {
        setTip({ text, x: e.clientX, y: e.clientY });
        return;
      }
      cancelTimer();
      const x = e.clientX;
      const y = e.clientY;
      timerRef.current = setTimeout(() => {
        setTip({ text, x, y });
        timerRef.current = null;
      }, SHOW_DELAY_MS);
    };

    const onMove = (e: MouseEvent) => {
      if (isTouchDevice()) return;
      if (!tipRef.current) return;
      const text = findTooltipText(e.target);
      if (!text) {
        cancelTimer();
        setTip(null);
        return;
      }
      setTip({ text, x: e.clientX, y: e.clientY });
    };

    const onLeave = () => {
      if (isTouchDevice()) return;
      cancelTimer();
      if (tipRef.current) setTip(null);
    };

    // 触摸设备：touchstart 立即显示，touchend 关闭
    // Touch device: show on touchstart, hide on touchend
    const onTouchStart = (e: TouchEvent) => {
      if (!isTouchDevice()) return;
      const text = findTooltipText(e.target);
      if (!text) { hide(); return; }
      const touch = e.touches[0];
      if (!touch) return;
      cancelTimer();
      setTip({ text, x: touch.clientX, y: touch.clientY });
    };

    const onTouchEnd = () => {
      if (!isTouchDevice()) return;
      hide();
    };

    document.addEventListener('mouseover', onOver, true);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseleave', onLeave);
    document.addEventListener('mousedown', onLeave);
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      document.removeEventListener('mouseover', onOver, true);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseleave', onLeave);
      document.removeEventListener('mousedown', onLeave);
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchEnd);
      cancelTimer();
    };
  }, []);

  // After render, measure the popover and clamp to viewport.
  useLayoutEffect(() => {
    if (!tip || !popoverRef.current) return;
    const rect = popoverRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = tip.x + 12;
    let top = tip.y + 16;
    if (left + rect.width > vw - 8) left = vw - rect.width - 8;
    if (left < 8) left = 8;
    // If we'd overflow the bottom, flip above the cursor instead.
    if (top + rect.height > vh - 8) top = tip.y - rect.height - 8;
    setPos({ left, top });
  }, [tip]);

  if (!mounted || !tip) return null;

  return createPortal(
    <div
      ref={popoverRef}
      className="fixed z-[9999] px-2 py-1 bg-popover text-popover-foreground text-xs font-mono rounded shadow-lg border border-brand whitespace-nowrap pointer-events-none max-w-[80vw] overflow-hidden text-ellipsis"
      style={{ left: pos.left, top: pos.top }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}
