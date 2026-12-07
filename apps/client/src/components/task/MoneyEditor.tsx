/**
 * 填金钱（docs/MONEY.md「填金额」）：一个金额输入框（只记人民币，左边固定写着 ¥）。
 * - 每个数自带符号：不带符号是负（支出），带 + 是正（收入），带 - 是负；算出来正的是收入，负的是支出。
 * - 可以写加减算式「334.76+6.56」，下面实时显示「= −¥328.20」。
 *   认不出（写到一半也算）或算出 0：那一行空着，「完成」变灰，回车也不存。输入时不提示错误。
 * - 回车或「完成」存，Esc 不存；输入框清空后存 = 清掉。
 * 任务详情胶囊、新建面板共用；解析和显示在 core money-ledger.ts。
 */
import { useEffect, useRef, useState } from 'react';
import { Button as RacButton } from 'react-aria-components';
import { formatSignedCny, moneyInputText, parseMoneyInput } from '@mindough/core';
import { tr } from '../../lib/i18n';

export function MoneyEditor({ value, onChange, onDone }: { value: number | null | undefined; onChange: (cents: number | null) => void; onDone?: () => void }) {
  const [text, setText] = useState(() => moneyInputText(value));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // 弹层打开时光标进输入框（手机上不抢：免得键盘一下子盖住）
    if (!window.matchMedia?.('(pointer: coarse)').matches) input.current?.focus();
  }, []);
  const parsed = parseMoneyInput(text);
  // 认不出（还没写完）或算出 0：不让存，但不提示
  const bad = parsed === 'invalid' || (!!parsed && parsed.cents === 0);
  const ok = parsed && parsed !== 'invalid' && parsed.cents !== 0 ? parsed : null;
  const save = () => {
    if (bad) return;
    onChange(ok ? ok.cents : null);
    onDone?.();
  };
  const note = ok
    ? `${ok.isExpression ? '= ' : ''}${formatSignedCny(ok.cents)}`
    : bad
      ? // 留一行空白占住高度，弹层不跳
        '\u00a0'
      : tr('只记人民币。不加符号是支出，收入前面加 +，也能写加减算式。');
  return (
    <div className="pop-section money-editor">
      <label className="money-input">
        <span className="money-input-sign" aria-hidden>
          ¥
        </span>
        <input
          ref={input}
          className="input"
          // 要打 + 和 -：手机上 decimal 键盘没有这两个键，用 text
          inputMode="text"
          enterKeyHint="done"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-label={tr('金额（元）')}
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
      <p className={`pop-note money-preview${ok ? (ok.cents < 0 ? ' is-expense' : ' is-income') : ''}`} aria-live="polite">
        {note}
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
        <RacButton className="btn btn-primary money-done" isDisabled={bad} onPress={save}>
          {tr('完成')}
        </RacButton>
      </div>
    </div>
  );
}
