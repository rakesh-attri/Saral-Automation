import type { Interaction } from '@saral/model';
import { INTERACTION_LABEL } from '../sections/common';
import { splitActions } from './summary';

/** What each action does, as a tooltip. */
const ACTION_TIP: Partial<Record<Interaction, string>> = {
  set: 'Fill in the field with a value',
  select: 'Pick values in a multi-select field',
  assert: 'Check the value the field shows',
  click: 'Click the element',
  clear: 'Empty the field',
  read: 'Read the value (store it under Advanced › Behaviour)',
};

/**
 * The step card's action: the most used actions for the target as segmented buttons, the rest
 * in a *More* list. `aria-label="Action"` radio group; the list is `More actions`.
 */
export function ActionPicker({
  offered,
  value,
  onChange,
}: {
  offered: Interaction[];
  value: Interaction;
  onChange: (i: Interaction) => void;
}) {
  const { primary, more } = splitActions(offered, value);
  const inMore = more.includes(value);
  return (
    <div className="action-picker">
      <div role="radiogroup" aria-label="Action" className="segmented">
        {primary.map((i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={i === value}
            title={ACTION_TIP[i] ?? INTERACTION_LABEL[i]}
            onClick={() => onChange(i)}
          >
            {INTERACTION_LABEL[i]}
          </button>
        ))}
      </div>
      {more.length > 0 && (
        <select
          aria-label="More actions"
          title="Other actions for this element"
          className={inMore ? 'active' : undefined}
          value={inMore ? value : ''}
          onChange={(e) => e.target.value && onChange(e.target.value as Interaction)}
        >
          <option value="">More…</option>
          {more.map((i) => (
            <option key={i} value={i}>
              {INTERACTION_LABEL[i]}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
