import { runStep, toText, type StepExecutor } from '@saral/engine';
import type { StepResult } from '@saral/engine';
import { UiActionStepSchema, type UiFillFieldsStep } from '@saral/model';
import { valueTypeOfField } from '../ui-action/edit';
import { describe, schema } from './schema';

/** Variable holding the value a Fill Fields child step sets. */
export const FILL_VALUE = 'FillValue';

/**
 * Fill Fields: inside a UI Page Context, sets every field of the page's object whose API name or
 * label matches a column of the row (or the columns mapped in `fields`), in column order, as
 * `ui.action` set steps, so the locators and type adapters are the same as for recorded steps.
 * Empty values and columns without a field are left out (logged). Output: the fields set.
 */
export const uiFillFields: StepExecutor<UiFillFieldsStep> = {
  type: 'ui.fillFields',
  schema,
  describe,
  async execute(step, ctx) {
    const object = ctx.pageContext?.object;
    if (!object) throw new Error('Fill Fields goes inside a UI Page Context for a record page');
    const row = ctx.value(step.row);
    if (!row || typeof row !== 'object' || Array.isArray(row))
      throw new Error(`Fill Fields: ${step.row} is not a record (a data row)`);
    const meta = await ctx.metadata(ctx.requireActiveConnection());
    const fields = (await meta.getObject(object)).fields;
    const byKey = (k: string) => {
      const l = k.trim().toLowerCase();
      return (
        fields.find((f) => f.apiName.toLowerCase() === l) ??
        fields.find((f) => f.label.toLowerCase() === l) ??
        null
      );
    };
    const mapped = Object.keys(step.fields).length > 0;
    const children: StepResult[] = [];
    const set: string[] = [];
    let n = 0;
    for (const [column, value] of Object.entries(row as Record<string, unknown>)) {
      const target = mapped ? step.fields[column] : column;
      if (!target) continue;
      const field = byKey(target);
      if (!field) {
        ctx.log(`Fill Fields: no ${object} field for column ${column}`);
        continue;
      }
      if (toText(value) === '') {
        ctx.log(`Fill Fields: ${column} is empty; ${field.apiName} left as it is`);
        continue;
      }
      const valueType = valueTypeOfField(field);
      const action = UiActionStepSchema.parse({
        id: `${step.id}f${n++}`,
        type: 'ui.action',
        label: `Set ${field.label}`,
        target: { kind: 'sfField', object, field: field.apiName, section: null },
        interaction: valueType === 'list' ? 'select' : 'set',
        value: { type: valueType, expr: `{${FILL_VALUE}}` },
      });
      ctx.vars.pushFrame('group', { [FILL_VALUE]: value });
      let r: StepResult;
      try {
        r = await runStep(action, ctx);
      } finally {
        ctx.vars.popFrame('group');
      }
      children.push(r);
      if (r.status === 'failed') return { children, failed: true, output: set };
      set.push(field.apiName);
    }
    if (set.length === 0)
      throw new Error(`Fill Fields: no column of the row matches a ${object} field`);
    return { children, output: set };
  },
};
