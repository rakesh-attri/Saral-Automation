import type { FieldMeta, Interaction, UiActionStep } from '@saral/model';
import type { ValueType } from '@saral/recorder';
import { VALUE_INTERACTIONS } from './builder';

/** Value type for a Salesforce field's metadata type. */
export function valueTypeOfField(f: Pick<FieldMeta, 'dataType'>): ValueType {
  const t = f.dataType.toLowerCase();
  if (t === 'picklist') return 'picklist';
  if (t === 'multipicklist') return 'list';
  if (t === 'boolean') return 'boolean';
  if (t === 'date' || t === 'datetime') return 'date';
  if (t === 'reference') return 'lookup';
  if (['currency', 'double', 'int', 'percent', 'long'].includes(t)) return 'number';
  return 'text';
}

/** The value type an action works with: its value's, else the field's, else text. */
export function actionValueType(step: UiActionStep, field?: FieldMeta | null): ValueType {
  const t = step.value?.type;
  if (t && t !== 'index') return t;
  return field ? valueTypeOfField(field) : 'text';
}

/**
 * Switches the interaction and keeps the step consistent: a value only for value interactions
 * (index type for "select by position"), an assertion only for assert, attribute / menu item only where
 * they mean something. Existing expressions are carried over.
 */
export function withInteraction(
  step: UiActionStep,
  interaction: Interaction,
  valueType: ValueType,
): UiActionStep {
  const { value, assertion, attribute, menuItem, dragTarget, ...rest } = step;
  const next: UiActionStep = { ...rest, interaction };
  if (VALUE_INTERACTIONS.includes(interaction))
    next.value = {
      type: interaction === 'selectByPosition' ? 'index' : valueType,
      expr: value?.expr ?? '',
    };
  if (interaction === 'assert')
    next.assertion = assertion ?? { op: 'equals', expected: value?.expr ?? '' };
  if (interaction === 'readAttribute' || interaction === 'assertState')
    next.attribute = attribute ?? 'visible';
  // Assert state keeps a check the user set (validation message, picklist options).
  if (interaction === 'assertState' && assertion) next.assertion = assertion;
  if (interaction === 'rightClick' && menuItem !== undefined) next.menuItem = menuItem;
  if (interaction === 'dragTo' && dragTarget) next.dragTarget = dragTarget;
  return next;
}

/** Changes the value type (a no-op for actions without a value, or select by position). */
export function withValueType(step: UiActionStep, valueType: ValueType): UiActionStep {
  if (!step.value || step.value.type === 'index') return step;
  return { ...step, value: { ...step.value, type: valueType } };
}
