"use client";

// 移动端底部 Tab 导航栏
// Mobile bottom tab navigation bar
//
// 仅在 < 640px 显示（sm:hidden），使用 emoji 图标以零依赖实现。
// 后续迭代可替换为 lucide-react 图标。
// 通过 useSwipeContext 获取面板切换状态，放在 SwipeableViewContainer 内部。

import { useSwipeContext } from "./SwipeableViewContainer";

export function MobileBottomTabs() {
  const { activeView, onViewChange } = useSwipeContext();

  const tabs = [
    { key: "agent", label: "Agent", icon: "💬" },
    { key: "explorer", label: "Explorer", icon: "📂" },
    { key: "console", label: "Console", icon: "⌨️" },
  ] as const;

  return (
    <div
      className="sm:hidden h-14 border-t border-border bg-card flex items-center justify-around flex-shrink-0 select-none"
      style={{ paddingBottom: "var(--safe-area-inset-bottom)" }}
    >
      {tabs.map((tab) => (
        <button
          key={tab.key}
          onClick={() => onViewChange(tab.key)}
          className={`flex flex-col items-center gap-0.5 px-4 py-1 text-xs transition-colors touch-manipulation ${
            activeView === tab.key ? "text-brand" : "text-muted-foreground"
          }`}
        >
          <span className="text-lg">{tab.icon}</span>
          <span>{tab.label}</span>
        </button>
      ))}
    </div>
  );
}