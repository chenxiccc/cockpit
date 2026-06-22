// 移动端检测 Hooks（零依赖，基于 window.matchMedia）
// Device detection hooks (zero dependencies, based on window.matchMedia)
//
// 三层检测策略 / Three-tier detection strategy:
//   1. 视口宽度 (viewport width) — 布局决策
//   2. 输入方式 (pointer type) — 交互行为切换
//   3. 触控能力 (touch capability) — API 能力检测
//
// 参考 yepanywhere / claude-code-viewer 的实战经验

import { useEffect, useState } from "react";

/** 移动端断点：视口宽度 <= 767px（对应 Tailwind `md` 断点） */
export const MOBILE_BREAKPOINT = 767;

/**
 * 同步获取 isMobile（用于 SSR 首屏避免闪烁）
 * Synchronous mobile detection for SSR-safe initial state
 */
export function getIsMobileSync(): boolean {
  if (typeof window === "undefined") return false;
  return window.innerWidth <= MOBILE_BREAKPOINT;
}

/**
 * useMediaQuery — 响应式媒体查询 Hook
 * Reactive media query hook based on window.matchMedia
 *
 * 使用 SSR 安全的初始值，避免 hydration 时首屏闪烁。
 * 底层使用浏览器原生 matchMedia API，仅在匹配状态变化时触发回调，
 * 性能优于监听 resize 事件。
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window !== "undefined") return window.matchMedia(query).matches;
    return false; // SSR 默认桌面端
  });

  useEffect(() => {
    const mql = window.matchMedia(query);
    setMatches(mql.matches);
    const handler = (e: MediaQueryListEvent) => setMatches(e.matches);
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, [query]);

  return matches;
}

/**
 * useIsMobile — 判断当前是否为移动端（视口宽度 <= 767px）
 * Convenience hook for mobile breakpoint detection
 */
export function useIsMobile(): boolean {
  return useMediaQuery(`(max-width: ${MOBILE_BREAKPOINT}px)`);
}

/**
 * useHasCoarsePointer — 判断是否为触摸输入设备（pointer: coarse）
 * Detects touch/coarse input devices (e.g. phone, tablet, touchscreen laptop)
 *
 * 用于替代仅依赖宽度的判断。iPad Pro 宽度 > 767px 但仍是触摸设备，
 * 需要此 hook 来正确切换 hover → click 交互。
 */
export function useHasCoarsePointer(): boolean {
  return useMediaQuery("(pointer: coarse)");
}

/**
 * useHasTouchCapability — 判断是否具备触控能力
 * Detects touch capability (navigator.maxTouchPoints > 0)
 *
 * 用于 API 能力检测（如是否启用 touch 手势），非布局决策。
 */
export function useHasTouchCapability(): boolean {
  const [hasTouch, setHasTouch] = useState(() => {
    if (typeof navigator !== "undefined") return navigator.maxTouchPoints > 0;
    return false;
  });

  useEffect(() => {
    setHasTouch(navigator.maxTouchPoints > 0);
  }, []);

  return hasTouch;
}