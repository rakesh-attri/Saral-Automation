import { useEffect, useState } from 'react';
import type { PageContext, Step, Target } from '@saral/model';
import type { ReadTestResult } from '../../../shared/ipc';
import { ErrorList } from './ErrorList';

const MODE_LABEL = { new: 'New', edit: 'Edit', view: 'View', clone: 'Clone' } as const;

export function describePage(p: PageContext): string {
  const where = p.object ?? p.page ?? p.app ?? p.pageObject?.export ?? p.kind;
  return [where, p.mode && MODE_LABEL[p.mode], p.recordType].filter(Boolean).join(' · ');
}

function describeTarget(t: Target): string {
  switch (t.kind) {
    case 'sfField':
      return t.field;
    case 'sfButton':
    case 'sfAction':
    case 'sfTab':
      return t.name;
    case 'sfRelatedList':
      return `${t.relationship} related list`;
    case 'poField':
      return `${t.pageObject.export}${t.pageObject.field ? `.${t.pageObject.field}` : ''}`;
  }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function describeStep(s: Step): string {
  switch (s.type) {
    case 'ui.onScreen':
      return `On screen: ${describePage(s.page)} (${s.connection})`;
    case 'group':
      return `Group: ${s.name}`;
    case 'ui.action': {
      const target = describeTarget(s.target);
      if (s.value) return `${cap(s.interaction)} ${target} = "${s.value.expr}"`;
      if (s.assertion)
        return `${cap(s.interaction)} ${target} ${s.assertion.op}${s.assertion.expected !== undefined ? ` "${s.assertion.expected}"` : ''}`;
      return `${cap(s.interaction)} ${target}`;
    }
    case 'ui.connect':
      return `Connect: ${s.connection}`;
    case 'ui.navigate': {
      const t = s.to;
      const where =
        t.kind === 'app'
          ? `app ${t.app}`
          : t.kind === 'objectHome'
            ? `${t.object} home`
            : t.kind === 'list'
              ? `${t.object} list${t.filter ? ` (${t.filter})` : ''}`
              : t.kind === 'new'
                ? `new ${t.object}`
                : t.kind === 'record'
                  ? `${t.object} ${t.recordId} (${t.mode})`
                  : t.url;
      return `Navigate: ${where}`;
    }
    case 'sf.create':
      return `Create ${s.object} (${s.connection})`;
    case 'sf.query':
      return `Query: ${s.soql}`;
    case 'sf.delete':
      return `Delete ${s.object} ${s.ids}`;
    case 'setValues':
      return `Set ${s.values.map((v) => `${v.name} = "${v.expr}"`).join(', ')}`;
    case 'assert':
      return `Assert ${s.actual} ${s.op}${s.expected !== undefined ? ` "${s.expected}"` : ''}`;
  }
}

interface Selection {
  selectedId?: string | null | undefined;
  onSelect?: ((id: string | null) => void) | undefined;
}

function StepNode({ step, selectedId, onSelect }: { step: Step } & Selection) {
  const children = 'steps' in step ? step.steps : [];
  const disabled = 'options' in step && step.options.disabled;
  const selected = selectedId === step.id;
  return (
    <li
      role="treeitem"
      aria-selected={selected}
      className={
        [disabled && 'disabled', selected && 'selected'].filter(Boolean).join(' ') || undefined
      }
    >
      <span
        className={`step ${step.type.replace('.', '-')}`}
        onClick={
          onSelect
            ? (e) => {
                e.stopPropagation();
                onSelect(selected ? null : step.id);
              }
            : undefined
        }
      >
        {step.label ?? describeStep(step)}
        <span className="muted"> {step.id}</span>
      </span>
      {children.length > 0 && (
        <ul role="group">
          {children.map((c) => (
            <StepNode key={c.id} step={c} selectedId={selectedId} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}

interface ViewerProps extends Selection {
  root: string;
  path: string;
  /** Bump to reload from disk (e.g. after the Builder added a step). */
  version?: number;
  /** Shown instead of "read-only" when the Builder edits this test. */
  recording?: boolean;
}

export function TestViewer({
  root,
  path,
  version = 0,
  recording,
  selectedId,
  onSelect,
}: ViewerProps) {
  const [result, setResult] = useState<ReadTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    window.saral
      .readTest(root, path)
      .then(setResult)
      .catch((e: unknown) => setError(String(e)));
  }, [root, path, version]);

  if (error)
    return (
      <p role="alert" className="error">
        {error}
      </p>
    );
  if (!result) return <p className="muted">Loading…</p>;
  if (!result.ok) return <ErrorList title="Validation errors" errors={[result.error]} />;
  const { test } = result;
  return (
    <article className="test-viewer">
      <h2>{test.name}</h2>
      <p className="muted">
        {path} · {test.id}
        {test.tags.length > 0 && ` · ${test.tags.join(', ')}`} ·{' '}
        {recording ? 'recording — new steps go after the selected step' : 'read-only'}
      </p>
      {test.description && <p>{test.description}</p>}
      <ul role="tree" aria-label="Steps" className="tree steps">
        {test.steps.map((s) => (
          <StepNode key={s.id} step={s} selectedId={selectedId ?? null} onSelect={onSelect} />
        ))}
      </ul>
    </article>
  );
}
