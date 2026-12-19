import { useEffect, useState } from 'react';
import type { GitBranchesDto, GitStatusDto } from '../../../shared/ipc';

export const GIT_STATUS_LABEL: Record<string, string> = {
  M: 'modified',
  A: 'added',
  D: 'deleted',
  '?': 'untracked',
  R: 'renamed',
  U: 'conflict',
};
/** Git badge letter per status: untracked files show N (new), conflicts ! (M12a-6). */
export const GIT_STATUS_SHORT: Record<string, string> = { '?': 'N', U: '!' };
/** Git badge colour class per status. */
export const GIT_STATUS_CLASS: Record<string, string> = {
  M: 'm',
  A: 'a',
  D: 'd',
  '?': 'n',
  R: 'r',
  U: 'c',
};

/**
 * Git panel: file status, stage / unstage, commit, push, pull and branches of the open project.
 * Git runs in main with the user's git credential helper; nothing here handles credentials.
 */
export function GitPanel({
  root,
  onStatus,
  onFilesChanged,
}: {
  root: string;
  /** Latest status (the explorer shows M/A/?/D badges from it). */
  onStatus?: (s: GitStatusDto) => void;
  /** Pull or branch switch changed files on disk. */
  onFilesChanged?: () => void;
}) {
  const [status, setStatus] = useState<GitStatusDto | null>(null);
  const [branches, setBranches] = useState<GitBranchesDto | null>(null);
  const [message, setMessage] = useState('');
  const [newBranch, setNewBranch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);

  const apply = (s: GitStatusDto) => {
    setStatus(s);
    onStatus?.(s);
    if (s.repo) void window.saral.gitBranches(root).then(setBranches, () => setBranches(null));
  };
  const act = async (label: string, fn: () => Promise<GitStatusDto>, changesFiles = false) => {
    setBusy(label);
    setNote(null);
    try {
      apply(await fn());
      setNote({ text: `${label}: done` });
      if (changesFiles) onFilesChanged?.();
    } catch (e) {
      setNote({ text: `${label}: ${String((e as Error).message ?? e)}`, error: true });
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => {
    void window.saral
      .gitStatus(root)
      .then(apply, (e: unknown) => setNote({ text: String(e), error: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per project
  }, [root]);

  if (!status) return <p className="muted">Reading git status…</p>;
  if (!status.repo)
    return (
      <section className="git-panel" aria-label="Git panel">
        <p className="muted">This project is not in a git repository.</p>
      </section>
    );
  const staged = status.files.filter((f) => f.staged);
  const unstaged = status.files.filter((f) => !f.staged);
  return (
    <section className="git-panel" aria-label="Git panel">
      <div className="run-toolbar" role="toolbar" aria-label="Git actions">
        <strong>
          Branch {status.branch ?? '(detached)'}
          {status.tracking ? ` → ${status.tracking}` : ''}
        </strong>
        <span className="muted">
          {status.ahead} ahead · {status.behind} behind
        </span>
        <button
          disabled={!!busy}
          onClick={() => void act('Pull', () => window.saral.gitPull(root), true)}
        >
          Pull
        </button>
        <button
          disabled={!!busy}
          onClick={() => void act('Push', () => window.saral.gitPush(root))}
        >
          Push
        </button>
        <button
          disabled={!!busy}
          onClick={() => void act('Refresh', () => window.saral.gitStatus(root))}
        >
          Refresh
        </button>
      </div>
      {busy && (
        <p className="muted" role="status">
          {busy}…
        </p>
      )}
      {note && (
        <p role={note.error ? 'alert' : 'status'} className={note.error ? 'error' : 'muted'}>
          {note.text}
        </p>
      )}
      <div role="group" aria-label="Branches">
        <label>
          Switch branch{' '}
          <select
            aria-label="Switch branch"
            value={branches?.current ?? status.branch ?? ''}
            disabled={!!busy}
            onChange={(e) => {
              const b = e.target.value;
              void act(`Switch to ${b}`, () => window.saral.gitCheckout(root, b), true);
            }}
          >
            {(branches?.all ?? [status.branch ?? '']).map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        <input
          aria-label="New branch name"
          placeholder="new-branch"
          value={newBranch}
          onChange={(e) => setNewBranch(e.target.value)}
        />
        <button
          disabled={!newBranch.trim() || !!busy}
          onClick={() =>
            void act(`Create branch ${newBranch.trim()}`, () =>
              window.saral.gitCreateBranch(root, newBranch.trim()),
            ).then(() => setNewBranch(''))
          }
        >
          Create branch
        </button>
      </div>
      <h4>Changes ({unstaged.length})</h4>
      <ul aria-label="Changes" className="git-files">
        {unstaged.map((f) => (
          <li key={`u:${f.path}`}>
            <span
              className={`git-badge git-${GIT_STATUS_CLASS[f.status] ?? 'm'}`}
              title={`Git: ${GIT_STATUS_LABEL[f.status] ?? f.status}`}
            >
              {GIT_STATUS_SHORT[f.status] ?? f.status}
            </span>{' '}
            <code>{f.path}</code>{' '}
            <button
              aria-label={`Stage ${f.path}`}
              disabled={!!busy}
              onClick={() => void act('Stage', () => window.saral.gitStage(root, [f.path]))}
            >
              Stage
            </button>
          </li>
        ))}
      </ul>
      {unstaged.length > 1 && (
        <button
          disabled={!!busy}
          onClick={() =>
            void act('Stage all', () =>
              window.saral.gitStage(
                root,
                unstaged.map((f) => f.path),
              ),
            )
          }
        >
          Stage all
        </button>
      )}
      <h4>Staged ({staged.length})</h4>
      <ul aria-label="Staged changes" className="git-files">
        {staged.map((f) => (
          <li key={`s:${f.path}`}>
            <span
              className={`git-badge git-${GIT_STATUS_CLASS[f.status] ?? 'm'}`}
              title={`Git: ${GIT_STATUS_LABEL[f.status] ?? f.status}`}
            >
              {GIT_STATUS_SHORT[f.status] ?? f.status}
            </span>{' '}
            <code>{f.path}</code>{' '}
            <button
              aria-label={`Unstage ${f.path}`}
              disabled={!!busy}
              onClick={() => void act('Unstage', () => window.saral.gitUnstage(root, [f.path]))}
            >
              Unstage
            </button>
          </li>
        ))}
      </ul>
      <textarea
        aria-label="Commit message"
        placeholder="Commit message"
        value={message}
        onChange={(e) => setMessage(e.target.value)}
      />
      <button
        disabled={!message.trim() || staged.length === 0 || !!busy}
        onClick={() =>
          void act('Commit', () => window.saral.gitCommit(root, message)).then(() => setMessage(''))
        }
      >
        Commit
      </button>
    </section>
  );
}

/** Clone a project: repository URL and folder name; the parent folder comes from a picker. */
export function CloneForm({
  onOpened,
}: {
  onOpened: (p: Awaited<ReturnType<typeof window.saral.gitClone>>) => void;
}) {
  const [url, setUrl] = useState('');
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      aria-label="Clone a project"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        window.saral
          .gitClone(url.trim(), folder.trim())
          .then(onOpened, (err: unknown) => setError(String((err as Error).message ?? err)))
          .finally(() => setBusy(false));
      }}
    >
      <input
        aria-label="Repository URL"
        placeholder="https://host/org/project.git"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <input
        aria-label="Clone folder name"
        placeholder="Folder (default: repository name)"
        value={folder}
        onChange={(e) => setFolder(e.target.value)}
      />
      <button type="submit" disabled={!url.trim() || busy}>
        {busy ? 'Cloning…' : 'Clone…'}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  );
}
