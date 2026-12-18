import { useState } from 'react';
import type { AssertOp, UiActionStep } from '@saral/model';
import { ASSERT_OPS, ValueEditor } from '../sections/common';
import { ASSERT_OP_LABEL } from './summary';

/**
 * Assert, front and centre: the check, the expected value and *Use current value* (reads what the
 * element shows in the Recorder's browser now). Ignore case, number locale and the variable to
 * store the value in stay under *Advanced › Action*.
 */
export function AssertEditor({
  step,
  options,
  current,
  readCurrent,
  onChange,
}: {
  step: UiActionStep;
  options: string[];
  /** Value the element showed when it was captured (null: not known). */
  current: string | null;
  /** Reads the value the element shows now; absent outside the Saral Recorder. */
  readCurrent?: (() => Promise<string>) | undefined;
  onChange: (s: UiActionStep) => void;
}) {
  const a = step.assertion ?? { op: 'equals' as const, expected: '' };
  const [now, setNow] = useState<string | null>(current);
  const [reading, setReading] = useState<string | null>(null);
  const needsValue = a.op !== 'empty' && a.op !== 'notEmpty';
  const setExpected = (expected: string) => onChange({ ...step, assertion: { ...a, expected } });
  return (
    <div className="assert-editor">
      <label>
        Check that the value
        <select
          aria-label="Check"
          title="How the value the step reads is compared"
          value={a.op}
          onChange={(e) => {
            const op = e.target.value as AssertOp;
            const { expected, ...rest } = a;
            onChange({
              ...step,
              assertion:
                op === 'empty' || op === 'notEmpty'
                  ? { ...rest, op }
                  : { ...rest, op, expected: expected ?? '' },
            });
          }}
        >
          {ASSERT_OPS.map((o) => (
            <option key={o} value={o}>
              {ASSERT_OP_LABEL[o]}
            </option>
          ))}
        </select>
      </label>
      {needsValue && (
        <ValueEditor
          label="Expected"
          value={a.expected ?? ''}
          options={options}
          placeholder="Expected value, {Variable} or {Function()}"
          onChange={setExpected}
        />
      )}
      {needsValue && (
        <div className="current-row">
          <button
            type="button"
            className="small"
            title="Fill in the value the element shows in the browser now"
            disabled={reading !== null && reading === 'reading'}
            onClick={() => {
              if (!readCurrent) {
                if (now !== null) setExpected(now);
                return;
              }
              setReading('reading');
              readCurrent()
                .then((v) => {
                  setNow(v);
                  setExpected(v);
                  setReading(null);
                })
                .catch((e: unknown) => setReading(String((e as Error).message ?? e)));
            }}
          >
            Use current value
          </button>
          <span className="hint" role="note" aria-label="Current value">
            {reading === 'reading'
              ? 'Reading…'
              : reading
                ? reading
                : now !== null
                  ? now
                    ? `On page now: ${now}`
                    : 'The field is empty now.'
                  : ''}
          </span>
        </div>
      )}
    </div>
  );
}
