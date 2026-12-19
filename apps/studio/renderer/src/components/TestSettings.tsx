import { useEffect, useMemo, useRef, useState } from 'react';
import type { Evidence, TestCase, TreeOp } from '@saral/model';
import {
  pathKey,
  setAt,
  settingsOf,
  testSettingsForm,
  validateTestSettings,
  type Path,
} from '@saral/steps/form';
import { SchemaForm } from './properties/SchemaForm';
import { APPLY_DELAY_MS } from './properties/PropertiesPanel';
import { Section } from './sections/common';
import { EvidenceFields, useProjectEvidence } from './EvidenceFields';

/**
 * Test settings: a form for the test-level fields (parameters, Test error mode, Reusable test
 * inputs / outputs, Data source, setup / teardown tests, Cleanup) and the test's Evidence. Valid edits are applied
 * (debounced) as one `settings` operation per field, like the step properties form.
 */
export function TestSettings({
  root,
  test,
  dataFiles,
  onApply,
  onClose,
}: {
  /** Project root: the project's Evidence shown as the inherited value. */
  root?: string;
  test: TestCase;
  /** Files under `data/`, offered for the Data source file. */
  dataFiles: readonly string[];
  onApply: (op: TreeOp) => Promise<unknown>;
  onClose: () => void;
}) {
  const node = useMemo(() => testSettingsForm(), []);
  const saved = useMemo(() => settingsOf(test as unknown as Record<string, unknown>), [test]);
  const [value, setValue] = useState<Record<string, unknown>>(saved);
  const pending = useRef<{ value: Record<string, unknown>; path: Path; field: string } | null>(
    null,
  );
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const errors = useMemo(() => validateTestSettings(value), [value]);
  const projectEvidence = useProjectEvidence(root);

  // The document wins when nothing is pending (undo, YAML edits, another window).
  const savedKey = JSON.stringify(saved);
  useEffect(() => {
    if (!pending.current) setValue(JSON.parse(savedKey) as Record<string, unknown>);
  }, [savedKey]);

  const flush = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const p = pending.current;
    pending.current = null;
    if (!p || Object.keys(validateTestSettings(p.value)).length > 0) return;
    await onApply({
      kind: 'settings',
      settings: p.value as never,
      coalesce: `settings:${pathKey(p.path)}`,
      field: p.field,
    });
  };
  useEffect(() => () => void flush(), []); // eslint-disable-line react-hooks/exhaustive-deps -- apply on close

  const change = (path: Path, v: unknown, field: string) => {
    const next = setAt(value, path, v);
    const prev = pending.current;
    if (prev && pathKey(prev.path) !== pathKey(path)) void flush();
    pending.current = { value: next, path, field };
    setValue(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), APPLY_DELAY_MS);
  };

  return (
    <section className="test-settings props-panel" aria-label="Test settings">
      <header>
        <strong>Test settings</strong>
        <span className="spacer" />
        <button onClick={() => void flush().then(onClose)}>Close</button>
      </header>
      <div className="props-body">
        <Section title="Settings">
          <SchemaForm node={node} value={value} errors={errors} onChange={change} />
        </Section>
        <Section title="Evidence">
          <p className="muted small">
            Screenshots, video and trace of this test. Inherit takes the plan&apos;s or
            project&apos;s setting; a step&apos;s Behaviour wins for its own screenshots.
          </p>
          <EvidenceFields
            idPrefix="test-evidence"
            value={value['evidence'] as Evidence | undefined}
            below={{ project: projectEvidence }}
            onChange={(v) => change(['evidence'], v, 'Evidence')}
          />
        </Section>
        {dataFiles.length > 0 && <p className="muted small">Data files: {dataFiles.join(', ')}</p>}
      </div>
    </section>
  );
}
