import { useState } from 'react';
import { ModelValidationError, StepSchema, parseYaml, toYaml, type Step } from '@saral/model';
import type { ModelErrorDto } from '../../../shared/ipc';
import { ErrorList } from './ErrorList';

interface Props {
  step: Step;
  /** Applies the edited step (kept under the same id); rejects with a user-facing message. */
  onApply: (step: Step) => Promise<void>;
  onClose: () => void;
  /** Render inside the properties panel ("Edit as YAML") instead of as a dialog. */
  inline?: boolean;
}

/** Raw YAML for one step, validated with the step schema before it replaces the step. */
export function StepYamlEditor({ step, onApply, onClose, inline = false }: Props) {
  const [text, setText] = useState(() => toYaml(step, StepSchema));
  const [errors, setErrors] = useState<ModelErrorDto | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const file = `${step.id}.yaml`;

  const apply = async () => {
    setMessage(null);
    let parsed: Step;
    try {
      parsed = parseYaml(text, StepSchema, file);
    } catch (e) {
      if (e instanceof ModelValidationError) setErrors(e.toJSON());
      else setMessage(String((e as Error).message ?? e));
      return;
    }
    setErrors(null);
    try {
      await onApply(parsed);
      onClose();
    } catch (e) {
      setMessage(String((e as Error).message ?? e));
    }
  };

  const body = (
    <>
      <textarea
        aria-label="Step YAML"
        spellCheck={false}
        rows={18}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void apply();
        }}
      />
      {errors && <ErrorList title="Step errors" errors={[errors]} />}
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}
      <div className="dialog-buttons">
        <button onClick={onClose}>{inline ? 'Back to form' : 'Cancel'}</button>
        <button onClick={() => void apply()}>Apply</button>
      </div>
    </>
  );

  if (inline)
    return (
      <div className="yaml-inline" role="group" aria-label="Edit step YAML">
        {body}
      </div>
    );
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog yaml-editor"
        role="dialog"
        aria-label="Edit step YAML"
        onClick={(e) => e.stopPropagation()}
      >
        <strong>Edit step {step.id}</strong>
        {body}
      </div>
    </div>
  );
}
