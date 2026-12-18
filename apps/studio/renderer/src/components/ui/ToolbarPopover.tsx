import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A toolbar button that opens a small panel of controls below it (Studio's *Record…*; M12a-3).
 * Closes on Esc or a click outside; the panel stays inside the window.
 */
export function ToolbarPopover({
  label,
  text,
  children,
}: {
  /** Accessible name of the panel (and the button's tooltip). */
  label: string;
  text: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);
  return (
    <div className="menu-anchor" ref={root}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={label}
        onClick={() => setOpen(!open)}
      >
        {text}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={label}
          className="popup-panel"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
