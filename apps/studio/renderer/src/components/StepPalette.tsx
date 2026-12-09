import { useMemo, useState } from 'react';
import type { StepType } from '@saral/model';
import { stepUis } from '@saral/steps/ui';

export interface PaletteEntry {
  type: StepType;
  title: string;
  category: string;
  keywords: string[];
}

export const PALETTE: PaletteEntry[] = stepUis.map((u) => ({
  type: u.type,
  title: u.title,
  category: u.category,
  keywords: u.keywords ?? [],
}));

/** Case-insensitive match on title, category, type or keywords; every word must match. */
export function filterPalette(entries: PaletteEntry[], q: string): PaletteEntry[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    const hay = `${e.title} ${e.category} ${e.type} ${e.keywords.join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

interface Props {
  /** "after Set Status", "inside Group: Fields"… */
  where: string;
  onPick: (type: StepType) => void;
  onClose: () => void;
}

/** Searchable step palette: type to filter, arrows to move, Enter to add, Esc to close. */
export function StepPalette({ where, onPick, onClose }: Props) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const hits = useMemo(() => filterPalette(PALETTE, q), [q]);
  const groups = useMemo(() => {
    const m = new Map<string, PaletteEntry[]>();
    for (const h of hits) m.set(h.category, [...(m.get(h.category) ?? []), h]);
    return [...m];
  }, [hits]);
  const current = hits[Math.min(active, hits.length - 1)];

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog palette"
        role="dialog"
        aria-label="Step palette"
        onClick={(e) => e.stopPropagation()}
      >
        <strong>Add step {where}</strong>
        <input
          type="search"
          aria-label="Search steps"
          placeholder="Search steps…"
          autoFocus
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, hits.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && current) {
              e.preventDefault();
              onPick(current.type);
            } else if (e.key === 'Escape') onClose();
          }}
        />
        <div role="listbox" aria-label="Step types" className="palette-list">
          {hits.length === 0 && <p className="muted">No step matches “{q}”.</p>}
          {groups.map(([category, entries]) => (
            <div key={category} role="group" aria-label={category}>
              <div className="palette-category">{category}</div>
              {entries.map((e) => (
                <div
                  key={e.type}
                  role="option"
                  aria-selected={e === current}
                  className={e === current ? 'palette-item active' : 'palette-item'}
                  onMouseEnter={() => setActive(hits.indexOf(e))}
                  onClick={() => onPick(e.type)}
                >
                  {e.title} <span className="muted">{e.type}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="dialog-buttons">
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
