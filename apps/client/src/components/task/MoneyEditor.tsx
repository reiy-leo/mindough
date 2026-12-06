/**
 * 填金钱（docs/MONEY.md「填金额」）：上面「支出 / 收入」两个按钮，下面输入金额（只记人民币，左边固定写着 ¥）。
 * - 输入框说了算：不加符号是支出，收入开头必须写 +；开头写 - 也是支出。
 * - 可以写加减算式「35.67+5.64-7.12」，下面实时显示「= −¥34.19」；开头的符号只定收支，后面的算式算金额。
 *   认不出、算出 0 或负数，「完成」变灰，下面写原因。
 * - 按钮跟着输入框开头的符号走；点按钮就改写开头的符号（收入加 +，支出去掉）。
 * - 回车或「完成」存，Esc 不存；输入框清空后存 = 清掉。
 * 任务详情胶囊、新建面板共用；解析和显示在 core money-ledger.ts。
 */
import { useEffect, useRef, useState } from 'react';
import { Button as RacButton } from 'react-aria-components';
import { formatSignedCny, moneyDirectionOfInput, moneyInputText, parseMoneyInput, withMoneyDirection, type MoneyDirection } from '@mindough/core';
import { Segmented } from '../../ui/primitives';
import { tr } from '../../lib/i18n';
import { trx } from '../../lib/trx';

export function MoneyEditor({ value, onChange, onDone }: { value: number | null | undefined; onChange: (cents: number | null) => void; onDone?: () => void }) {
  const [text, setText] = useState(() => moneyInputText(value));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // 弹层打开时光标进输入框（手机上不抢：免得键盘一下子盖住）
    if (!window.matchMedia?.('(pointer: coarse)').matches) input.current?.focus();
  }, []);
  const parsed = parseMoneyInput(text);
  const bad = parsed === 'invalid' || parsed === 'nonpositive';
  const ok = parsed && !bad ? parsed : null;
  const dir = moneyDirectionOfInput(text);
  const save = () => {
    if (bad) return;
    onChange(ok ? ok.cents : null);
    onDone?.();
  };
  const note =
    parsed === 'invalid'
      ? trx('看不懂这个金额。可以写数字或加减算式，比如 {example}', { example: <span className="money-example">35.67+5.64-7.12</span> })
      : parsed === 'nonpositive'
        ? tr('算出来要大于 0。开头的 + 或 - 只定收支')
        : ok
          ? `${ok.isExpression ? '= ' : ''}${formatSignedCny(ok.cents)}`
          : tr('只记人民币。不加符号是支出，收入前面加 +，也能写加减算式。');
  return (
    <div className="pop-section money-editor">
      <Segmented<MoneyDirection>
        label={tr('收支')}
        value={dir}
        onChange={(d) => {
          // 点按钮改写开头的符号：收入加 +，支出去掉
          setText((t) => withMoneyDirection(t, d));
          input.current?.focus();
        }}
        options={[
          { id: 'expense', label: tr('支出') },
          { id: 'income', label: tr('收入') },
        ]}
      />
      <label className={`money-input${bad ? ' is-invalid' : ''}`}>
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
          aria-invalid={bad || undefined}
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
      <p className={`pop-note money-preview${bad ? ' is-invalid' : ok ? (ok.cents < 0 ? ' is-expense' : ' is-income') : ''}`} aria-live="polite">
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
