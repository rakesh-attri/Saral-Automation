/**
 * Per-test UI state kept in the renderer's localStorage (no secrets, no Node APIs): which tree
 * nodes are collapsed. Keyed by project root + test path.
 */
import { useCallback, useMemo, useState } from 'react';
import { flatten, isContainer, type Step } from '@saral/model';

const key = (root: string, relPath: string) => `saral.tree.collapsed:${root}:${relPath}`;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadCollapsed(root: string, relPath: string): Set<string> {
  try {
    const raw = storage()?.getItem(key(root, relPath));
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveCollapsed(root: string, relPath: string, ids: ReadonlySet<string>): void {
  const s = storage();
  if (!s) return;
  try {
    if (ids.size === 0) s.removeItem(key(root, relPath));
    else s.setItem(key(root, relPath), JSON.stringify([...ids].sort()));
  } catch {
    // Storage full or disabled: collapse state is a convenience only.
  }
}

/** Containers that have children (the only nodes that can collapse). */
export const collapsibleIds = (steps: Step[]): string[] =>
  flatten(steps)
    .filter((s) => isContainer(s) && s.steps.length > 0)
    .map((s) => s.id);

/** Steps in display order, skipping the children of collapsed containers. */
export function visibleSteps(steps: Step[], collapsed: ReadonlySet<string>): Step[] {
  const out: Step[] = [];
  const walk = (list: Step[]) => {
    for (const s of list) {
      out.push(s);
      if (isContainer(s) && !collapsed.has(s.id)) walk(s.steps);
    }
  };
  walk(steps);
  return out;
}

/**
 * Collapsed ids for one test, remembered across sessions. Ids that no longer exist are ignored
 * (deleted steps, edits outside Studio) and dropped from storage on the next change. The editor is
 * remounted per test, so `root` / `relPath` are fixed for a mounted instance.
 */
export function useCollapsed(root: string, relPath: string, steps: Step[] | null) {
  const [stored, setStored] = useState<Set<string>>(() => loadCollapsed(root, relPath));
  const collapsed = useMemo(() => {
    if (!steps) return stored;
    const live = new Set(collapsibleIds(steps));
    const kept = [...stored].filter((id) => live.has(id));
    return kept.length === stored.size ? stored : new Set(kept);
  }, [stored, steps]);

  const set = useCallback(
    (next: Set<string>) => {
      setStored(next);
      saveCollapsed(root, relPath, next);
    },
    [root, relPath],
  );
  return [collapsed, set] as const;
}
