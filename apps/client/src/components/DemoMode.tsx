/**
 * 演示模式的确认框（Rei 2026-11-18，docs/DEMO-MODE.md）：设置 → 账户里「关闭演示模式」用它。
 * 侧栏的演示徽标 2026-12-13 并进了场景徽标（components/Scenario.tsx ScenarioBadge），换场景（含进出演示）用 ScenarioSwitchDialog。
 * 关了以后回到这台设备上次用的场景（lib/scenario.ts savedScenarioId）。
 */
import type { Store } from '@mindough/core';
import { ConfirmDialog } from '../ui/primitives';
import { switchDemoMode } from '../lib/demo-mode';
import { tr } from '../lib/i18n';

export function DemoOffDialog({ isOpen, onOpenChange, store }: { isOpen: boolean; onOpenChange: (open: boolean) => void; store: Store }) {
  return (
    <ConfirmDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={tr('关闭演示模式？')}
      message={tr('回到你自己的数据。演示数据会留着，以后可以在 设置 → 使用场景 里再打开。')}
      confirmLabel={tr('关闭演示模式')}
      onConfirm={() => void switchDemoMode(store, false)}
    />
  );
}
