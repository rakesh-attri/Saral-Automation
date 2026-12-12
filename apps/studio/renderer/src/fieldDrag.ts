import type { FieldDrop } from '@saral/steps/builder';

/**
 * Drags from outside the step tree: a field or an object from the Metadata Explorer (Field drop,
 * Object drop) or a test from the project explorer (Call by drag). The data travels in the drag
 * under its own type; while the drag is on, `activeExternalDrag()` also returns it, since browsers
 * hide drag data until the drop and the tree needs it for its drop guide.
 */
export const FIELD_DRAG_TYPE = 'application/x-saral-field';
export const OBJECT_DRAG_TYPE = 'application/x-saral-object';
export const TEST_DRAG_TYPE = 'application/x-saral-test';

export type ExternalDrag =
  | { kind: 'field'; field: FieldDrop }
  | { kind: 'object'; object: string }
  | { kind: 'test'; path: string };

let active: ExternalDrag | null = null;

export function startFieldDrag(dt: DataTransfer, d: FieldDrop): void {
  active = { kind: 'field', field: d };
  dt.effectAllowed = 'copy';
  dt.setData(FIELD_DRAG_TYPE, JSON.stringify(d));
  dt.setData('text/plain', `${d.object}.${d.field}`);
}

export function startObjectDrag(dt: DataTransfer, object: string): void {
  active = { kind: 'object', object };
  dt.effectAllowed = 'copy';
  dt.setData(OBJECT_DRAG_TYPE, object);
  dt.setData('text/plain', object);
}

export function startTestDrag(dt: DataTransfer, path: string): void {
  active = { kind: 'test', path };
  dt.effectAllowed = 'copy';
  dt.setData(TEST_DRAG_TYPE, path);
  dt.setData('text/plain', path);
}

export function endFieldDrag(): void {
  active = null;
}
export const endExternalDrag = endFieldDrag;

/** What is being dragged in from outside the tree, if anything. */
export function activeExternalDrag(dt?: DataTransfer | null): ExternalDrag | null {
  if (active) return active;
  if (!dt) return null;
  if (dt.types.includes(OBJECT_DRAG_TYPE)) {
    const object = dt.getData(OBJECT_DRAG_TYPE);
    return object ? { kind: 'object', object } : null;
  }
  if (dt.types.includes(TEST_DRAG_TYPE)) {
    const path = dt.getData(TEST_DRAG_TYPE);
    return path ? { kind: 'test', path } : null;
  }
  const raw = dt.types.includes(FIELD_DRAG_TYPE) ? dt.getData(FIELD_DRAG_TYPE) : '';
  if (!raw) return null;
  try {
    return { kind: 'field', field: JSON.parse(raw) as FieldDrop };
  } catch {
    return null;
  }
}

/** The field being dragged, when the drag carries one. */
export function activeFieldDrag(dt?: DataTransfer | null): FieldDrop | null {
  const d = activeExternalDrag(dt);
  return d?.kind === 'field' ? d.field : null;
}
