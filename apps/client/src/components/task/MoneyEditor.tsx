/**
 * 填金钱（Rei 2026-12-06「添加一个"金钱"属性，正数表示挣了多少，负数表示花了多少」，docs/MONEY.md）：
 * 上面「支出 / 收入」两个按钮定正负，下面输入金额（只记人民币，左边固定写着 ¥）。
 * 也能直接打正负号（「-35」「+2000」），打了就跟着切换按钮。回车或「完成」存，Esc 不存；输入框清空后存 = 清掉。
 * 任务详情胶囊、新建面板共用；解析和显示在 core money-ledger.ts。
 */
import { useEffect, useRef, useState } from 'react';
import { Button as RacButton } from 'react-aria-components';
import { formatSignedCny, moneyDirectionOf, moneyInputText, parseMoneyInput, type MoneyDirection } from '@mindough/core';
import { Segmented } from '../../ui/primitives';
import { tr } from '../../lib/i18n';

export function MoneyEditor({ value, onChange, onDone }: { value: number | null | undefined; onChange: (cents: number | null) => void; onDone?: () => void }) {
  const [dir, setDir] = useState<MoneyDirection>(moneyDirectionOf(value) ?? 'expense');
  const [text, setText] = useState(() => moneyInputText(value));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // 弹层打开时光标进输入框（手机上不抢：免得键盘一下子盖住）
    if (!window.matchMedia?.('(pointer: coarse)').matches) input.current?.focus();
  }, []);
  const parsed = parseMoneyInput(text, dir);
  const invalid = parsed === 'invalid';
  // 打了正负号就跟着它显示方向
  const shownDir: MoneyDirection = parsed && parsed !== 'invalid' && parsed.sign ? (parsed.sign === '-' ? 'expense' : 'income') : dir;
  const save = () => {
    if (invalid) return;
    onChange(parsed ? parsed.cents : null);
    onDone?.();
  };
  return (
    <div className="pop-section money-editor">
      <Segmented<MoneyDirection>
        label={tr('收支')}
        value={shownDir}
        onChange={(d) => {
          setDir(d);
          // 按了按钮就去掉手打的正负号，听按钮的
          setText((t) => t.replace(/^\s*[+\-−–—－]\s*/, ''));
          input.current?.focus();
        }}
        options={[
          { id: 'expense', label: tr('支出') },
          { id: 'income', label: tr('收入') },
        ]}
      />
      <label className={`money-input${invalid ? ' is-invalid' : ''}`}>
        <span className="money-input-sign" aria-hidden>
          ¥
        </span>
        <input
          ref={input}
          className="input"
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          aria-label={tr('金额（元）')}
          aria-invalid={invalid || undefined}
          placeholder="0.00"
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              save();
            }
          }}
        />
      </label>
      <p className={`pop-note money-preview${invalid ? ' is-invalid' : parsed ? (parsed.cents < 0 ? ' is-expense' : ' is-income') : ''}`} aria-live="polite">
        {invalid ? tr('看不懂这个金额，只填数字就行') : parsed ? formatSignedCny(parsed.cents) : tr('只记人民币。正数是收入，负数是支出。')}
      </p>
      <div className="money-actions">
        {!!value && (
          <RacButton
            className="date-clear"
            onPress={() => {
              onChange(null);
              onDone?.();
            }}
          >
            {tr('清除')}
          </RacButton>
        )}
        <RacButton className="btn btn-primary money-done" isDisabled={invalid} onPress={save}>
          {tr('完成')}
        </RacButton>
      </div>
    </div>
  );
}
