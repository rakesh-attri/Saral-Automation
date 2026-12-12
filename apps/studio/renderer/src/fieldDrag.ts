import type { FieldDrop } from '@saral/steps/builder';

/**
 * Field drop: a field dragged from the Metadata Explorer onto the step tree. The data travels in
 * the drag under FIELD_DRAG_TYPE; while the drag is on, `activeFieldDrag()` also returns it, since
 * browsers hide drag data until the drop and the tree needs the object for its drop guide.
 */
export const FIELD_DRAG_TYPE = 'application/x-saral-field';

let active: FieldDrop | null = null;

export function startFieldDrag(dt: DataTransfer, d: FieldDrop): void {
  active = d;
  dt.effectAllowed = 'copy';
  dt.setData(FIELD_DRAG_TYPE, JSON.stringify(d));
  dt.setData('text/plain', `${d.object}.${d.field}`);
}

export function endFieldDrag(): void {
  active = null;
}

/** The field being dragged, when the drag carries one. */
export function activeFieldDrag(dt?: DataTransfer | null): FieldDrop | null {
  if (active) return active;
  const raw = dt?.types.includes(FIELD_DRAG_TYPE) ? dt.getData(FIELD_DRAG_TYPE) : '';
  if (!raw) return null;
  try {
    return JSON.parse(raw) as FieldDrop;
  } catch {
    return null;
  }
}
