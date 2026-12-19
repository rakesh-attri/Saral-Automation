import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon, type IconName } from '../ui/Icon';

export type MenuEntry =
  | {
      kind: 'item';
      label: string;
      title: string;
      onSelect: () => void;
      disabled?: boolean | undefined;
    }
  | {
      kind: 'check';
      label: string;
      title: string;
      checked: boolean;
      onChange: (on: boolean) => void;
      disabled?: boolean | undefined;
    }
  | { kind: 'separator' };

/**
 * The Docked Recorder's *More* menu (⋯): everything that is not the main action. Opens below
 * the button, closes on a pick, Esc or a click outside; ↑ ↓ move between items. Studio's
 * toolbar uses it too, with its own name and tooltip (M12a-3).
 */
export function RecorderMenu({
  entries,
  label = 'More',
  title = 'More: Run from here, browser and recording options, Variables, Undock…',
  align = 'end',
  icon = 'more',
}: {
  entries: MenuEntry[];
  label?: string;
  title?: string;
  /** Which edge of the button the menu lines up with. */
  align?: 'start' | 'end';
  /** The button's icon (default ⋯; the Help menu has ?). */
  icon?: IconName;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', outside);
    root.current?.querySelector<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)')?.focus();
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [
      ...(root.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ??
        []),
    ];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? at + 1 : at - 1;
    items[(next + items.length) % items.length]?.focus();
  };
  return (
    <div className="menu-anchor" ref={root}>
      <button
        ref={button}
        type="button"
        className="icon-button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title}
        onClick={() => setOpen(!open)}
      >
        <Icon name={icon} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className={`popup-menu${align === 'start' ? ' align-start' : ''}`}
          onKeyDown={keys}
        >
          {entries.map((e, i) =>
            e.kind === 'separator' ? (
              <hr key={i} />
            ) : e.kind === 'check' ? (
              <button
                key={i}
                type="button"
                role="menuitemcheckbox"
                aria-checked={e.checked}
                title={e.title}
                disabled={e.disabled}
                onClick={() => {
                  e.onChange(!e.checked);
                  close();
                }}
              >
                <span className="menu-check">{e.checked && <Icon name="check" size={14} />}</span>
                {e.label}
              </button>
            ) : (
              <button
                key={i}
                type="button"
                role="menuitem"
                title={e.title}
                disabled={e.disabled}
                onClick={() => {
                  close();
                  e.onSelect();
                }}
              >
                <span className="menu-check" />
                {e.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
