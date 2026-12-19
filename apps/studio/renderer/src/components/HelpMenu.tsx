import { useEffect, useState, type ReactNode } from 'react';
import type { AppInfo, HelpAction } from '../../../shared/ipc';
import { RecorderMenu } from './recorder/RecorderMenu';
import { MiniMarkdown, latestSections } from '../miniMarkdown';
import { SHORTCUTS } from '../shortcuts';
import { reportBody } from '../messageLog';
import { errText } from '../plainMessage';
import quickStart from '../../../../../docs/quick-start.md?raw';
import changelog from '../../../../../docs/CHANGELOG.md?raw';

/** Quick start screenshots, by file name (bundled with the renderer). */
const SHOTS = import.meta.glob<string>('../../../../../docs/screenshots/{m12a-2,m12a-4}/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
});
const shotUrl = (src: string): string | undefined => {
  const rel = src.replace(/^\.?\/?/, '');
  const hit = Object.entries(SHOTS).find(([p]) => p.endsWith(`/${rel}`));
  return hit?.[1];
};

/** How many CHANGELOG sections What's new shows. */
export const WHATS_NEW_SECTIONS = 5;

export const HELP_ENTRIES: { action: HelpAction; label: string; title: string }[] = [
  {
    action: 'quickStart',
    label: 'Quick start',
    title: 'From a new project to a recorded, run test',
  },
  {
    action: 'setupGuide',
    label: 'Setup guide…',
    title: 'Project, connection, Sync Metadata and a first test, step by step',
  },
  {
    action: 'shortcuts',
    label: 'Keyboard shortcuts',
    title: 'Keys of the step tree, dialogs and the Saral Recorder',
  },
  { action: 'whatsNew', label: "What's new", title: 'The latest changes to Studio' },
  {
    action: 'reportProblem',
    label: 'Report a problem…',
    title: 'Copy the details or open a GitHub issue',
  },
];

/** Help menu (?) in the Studio toolbar and on the Welcome screen (M12a-4). */
export function HelpMenu({ onSelect }: { onSelect: (a: HelpAction) => void }) {
  return (
    <RecorderMenu
      label="Help menu"
      title="Help: Quick start, Setup guide, Keyboard shortcuts, What's new, Report a problem"
      icon="help"
      entries={HELP_ENTRIES.flatMap((e) => [
        ...(e.action === 'reportProblem' ? [{ kind: 'separator' as const }] : []),
        {
          kind: 'item' as const,
          label: e.label,
          title: e.title,
          onSelect: () => onSelect(e.action),
        },
      ])}
    />
  );
}

function HelpDialog(props: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}
    >
      <div
        className={`dialog help-dialog${props.wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        onKeyDown={(e) => e.key === 'Escape' && props.onClose()}
      >
        <header>
          <h3>{props.title}</h3>
        </header>
        <div className="help-content">{props.children}</div>
        <footer>
          {props.footer}
          <span className="spacer" />
          <button type="button" autoFocus title="Close (Esc)" onClick={props.onClose}>
            Close
          </button>
        </footer>
      </div>
    </div>
  );
}

/** The dialog of a Help menu item (Setup guide is opened by the caller). */
export function HelpDialogs(props: {
  action: HelpAction | null;
  onClose: () => void;
  onSetupGuide: () => void;
  /** Name of the open project (Report a problem); never its path. */
  projectName: string | null;
}) {
  const { action, onClose } = props;
  if (action === 'quickStart')
    return (
      <HelpDialog
        title="Quick start"
        wide
        onClose={onClose}
        footer={
          <button type="button" onClick={props.onSetupGuide}>
            Open the Setup guide
          </button>
        }
      >
        <MiniMarkdown text={quickStart} image={shotUrl} />
      </HelpDialog>
    );
  if (action === 'shortcuts')
    return (
      <HelpDialog title="Keyboard shortcuts" onClose={onClose}>
        {SHORTCUTS.map((g) => (
          <section key={g.title}>
            <h4>{g.title}</h4>
            <table className="shortcut-table">
              <tbody>
                {g.items.map((s) => (
                  <tr key={`${s.keys}-${s.does}`}>
                    <td>
                      <kbd>{s.keys}</kbd>
                    </td>
                    <td>{s.does}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
        <p className="muted">On macOS use ⌘ for Ctrl.</p>
      </HelpDialog>
    );
  if (action === 'whatsNew')
    return (
      <HelpDialog title="What's new" wide onClose={onClose}>
        <MiniMarkdown text={latestSections(changelog, WHATS_NEW_SECTIONS)} />
      </HelpDialog>
    );
  if (action === 'reportProblem')
    return <ReportProblem projectName={props.projectName} onClose={onClose} />;
  return null;
}

function ReportProblem({
  projectName,
  onClose,
}: {
  projectName: string | null;
  onClose: () => void;
}) {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [what, setWhat] = useState('');
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  useEffect(() => {
    window.saral
      .getAppInfo()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);
  const body = reportBody(info, projectName, undefined, what);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${title ? `${title}\n\n` : ''}${body}`);
      setStatus({ text: 'Details copied.' });
    } catch (e) {
      setStatus({ text: errText(e), error: true });
    }
  };
  const open = async () => {
    try {
      await window.saral.openIssue(title.trim() || 'Problem in Studio', body);
      setStatus({ text: 'The new issue opened in your browser.' });
    } catch (e) {
      setStatus({ text: errText(e), error: true });
    }
  };
  return (
    <HelpDialog
      title="Report a problem"
      wide
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={() => void copy()}>
            Copy details
          </button>
          <button type="button" className="primary" onClick={() => void open()}>
            Open GitHub issue
          </button>
        </>
      }
    >
      <p className="muted">
        The details hold the Studio version, your system, the project name and the last messages
        Studio showed, with file paths and user names masked. No passwords or tokens.
      </p>
      <label>
        Title
        <input
          aria-label="Problem title"
          placeholder="Problem in Studio"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label>
        What happened
        <textarea
          aria-label="What happened"
          rows={3}
          value={what}
          onChange={(e) => setWhat(e.target.value)}
        />
      </label>
      <pre className="report-preview" aria-label="Details">
        {body}
      </pre>
      {status && (
        <p role={status.error ? 'alert' : 'status'} className={status.error ? 'error' : 'muted'}>
          {status.text}
        </p>
      )}
    </HelpDialog>
  );
}
