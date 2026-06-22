"use client";

// 触摸滑动手势 Hook
// Touch swipe gesture hook
//
// 参考 claude-code-viewer 实现，使用 passive touch 监听，
// 仅 touchstart + touchend 计算方向，不监听 touchmove 提升性能。
// Reference: claude-code-viewer useSwipeGesture

import { useCallback, useRef } from "react";

interface SwipeGestureOptions {
  /** 滑动方向回调 */
  onSwipe: (direction: "left" | "right") => void;
  /** 最小水平滑动距离（默认 50px） */
  threshold?: number;
  /** 垂直/水平比阈值，防止斜向滑动误判（默认 0.75） */
  maxVerticalRatio?: number;
  /** 右滑边缘检测宽度，0 = 全区域（默认 0） */
  edgeWidth?: number;
  /** 是否启用（默认 true） */
  enabled?: boolean;
}

interface TouchState {
  startX: number;
  startY: number;
}

/**
 * useSwipeGesture — 触摸滑动手势 Hook
 * 返回 callback ref，挂载到需要检测滑动的 DOM 元素上。
 *
 * 用途：ProjectSidebar 左滑关闭、后续迭代的面板间滑动。
 */
export function useSwipeGesture({
  onSwipe,
  threshold = 50,
  maxVerticalRatio = 0.75,
  edgeWidth = 0,
  enabled = true,
}: SwipeGestureOptions): (element: HTMLElement | null) => void {
  const touchRef = useRef<TouchState | null>(null);
  const elementRef = useRef<HTMLElement | null>(null);

  const ref = useCallback(
    (element: HTMLElement | null) => {
      // 清理旧元素的事件监听
      // Cleanup old element listeners
      const oldEl = elementRef.current;
      if (oldEl) {
        oldEl.removeEventListener("touchstart", handleTouchStart);
        oldEl.removeEventListener("touchend", handleTouchEnd);
        oldEl.removeEventListener("touchcancel", handleTouchCancel);
      }

      elementRef.current = element;

      if (element && enabled) {
        element.addEventListener("touchstart", handleTouchStart, { passive: true });
        element.addEventListener("touchend", handleTouchEnd, { passive: true });
        element.addEventListener("touchcancel", handleTouchCancel, { passive: true });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, onSwipe, threshold, maxVerticalRatio, edgeWidth]
  );

  function handleTouchStart(e: TouchEvent) {
    // 多指触摸时，始终跟踪第一个触摸点（第一个手指）
    // Track the first touch point for multi-touch scenarios
    const touch = e.touches[0];
    if (!touch) return;
    touchRef.current = { startX: touch.clientX, startY: touch.clientY };
  }

  function handleTouchEnd(e: TouchEvent) {
    if (!touchRef.current) return;
    const touch = e.changedTouches[0];
    if (!touch) return;

    const startX = touchRef.current.startX;
    const startY = touchRef.current.startY;
    const deltaX = touch.clientX - startX;
    const deltaY = touch.clientY - startY;
    touchRef.current = null;

    // 垂直滑动过大，忽略
    // Ignore if vertical movement is too large
    if (Math.abs(deltaY) > Math.abs(deltaX) * maxVerticalRatio) return;

    // 水平距离不足，忽略
    // Ignore if horizontal distance is below threshold
    if (Math.abs(deltaX) < threshold) return;

    // 右滑边缘检测：如果设置了 edgeWidth 且起始点不在边缘，忽略右滑
    // Edge detection for right swipe: only trigger if start is within edge zone
    if (deltaX > 0 && edgeWidth > 0) {
      const el = elementRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        if (startX - rect.left > edgeWidth) {
          return;
        }
      }
    }

    const direction = deltaX > 0 ? "right" : "left";
    onSwipe(direction);
  }

  function handleTouchCancel() {
    touchRef.current = null;
  }

  return ref;
}