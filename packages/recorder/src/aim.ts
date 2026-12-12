// Must stay self-contained: `aimMismatch` is serialised into the recorder script with
// Function.prototype.toString (see inject.ts), so it may not reference anything outside itself.

/**
 * Field labels seen around one right-click. `null` means "not inside a field" (a button, a header…).
 */
export interface AimCheck {
  /** Field highlighted by the last hover: what the user aimed at. `undefined` when there was no hover. */
  aimed?: string | null | undefined;
  /** Field of the contextmenu event's own target (its composed path). */
  target: string | null;
  /** Field of the element under the pointer, re-read when the right-click arrives. `undefined` = not checked. */
  underPointer?: string | null | undefined;
}

/**
 * Guard against recording a field the user did not aim at (K03): the form scrolled or re-rendered
 * between aiming and the right-click, so the click landed on a neighbouring field. Returns a warning
 * when the labels disagree, or `null` when the capture is safe.
 */
export function aimMismatch(c: AimCheck): string | null {
  const norm = (s: string | null | undefined): string | null =>
    s == null
      ? null
      : String(s)
          .replace(/^\s*\*\s*|\s*\*\s*$/g, '') // required-field marker
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase() || null;
  const name = (s: string | null | undefined): string => (s == null ? 'another element' : `"${s}"`);
  const target = norm(c.target);
  if (c.underPointer !== undefined && norm(c.underPointer) !== target)
    return `The page moved during the right-click: it reached ${name(c.target)} but the pointer is now on ${name(c.underPointer)}. Nothing was recorded; right-click again.`;
  if (c.aimed !== undefined && c.aimed !== null && norm(c.aimed) !== target)
    return `The page moved during the right-click: ${name(c.aimed)} was highlighted but the click reached ${name(c.target)}. Nothing was recorded; right-click again.`;
  return null;
}
