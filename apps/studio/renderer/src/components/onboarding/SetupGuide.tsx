import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type {
  CliAliasDto,
  OrgInfoDto,
  ProjectSnapshot,
  WarmUpProgressDto,
} from '../../../../shared/ipc';
import { LogoMark } from '../ui/LogoMark';
import { errText, plainMessage } from '../../plainMessage';

/** Objects the Setup guide's Sync Metadata reads up front (the first test records a Lead). */
export const SYNC_OBJECTS = ['Lead', 'Account', 'Contact', 'Opportunity', 'Case'] as const;

export const STEPS = [
  'Welcome',
  'Project',
  'Connect to Salesforce',
  'Test connection',
  'Sync Metadata',
  'Record your first test',
] as const;
export type GuideStep = 0 | 1 | 2 | 3 | 4 | 5;

const LOGIN_URLS = [
  { url: 'https://login.salesforce.com', label: 'Production or Developer Edition' },
  { url: 'https://test.salesforce.com', label: 'Sandbox' },
] as const;

/** A connection or alias name from free text: letters, digits, `.`, `_`, `-`. */
export const safeName = (s: string) =>
  s
    .trim()
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '');

export interface GuideResult {
  project: ProjectSnapshot;
  connection: string;
  /** *Record your first test*: open the New Test dialog filled in. */
  recordFirst: boolean;
}

interface Props {
  /** The project open now (the guide was reopened from Help): it starts at Connect. */
  project: ProjectSnapshot | null;
  onProject: (p: ProjectSnapshot) => void;
  onFinish: (r: GuideResult) => void;
  /** *Skip setup*, or closing the guide. */
  onSkip: () => void;
}

/**
 * Setup guide (M12a-4): Welcome → project → Connect to Salesforce → Test connection → Sync
 * Metadata → Record your first test. Every step can be skipped; Help reopens it.
 */
export function SetupGuide({ project, onProject, onFinish, onSkip }: Props) {
  const [step, setStep] = useState<GuideStep>(project ? 2 : 0);
  const [connection, setConnection] = useState('');
  const go = (s: GuideStep) => setStep(s);

  return (
    <div className="setup-guide" role="dialog" aria-modal="true" aria-label="Setup guide">
      <div className="setup-card">
        <header>
          <LogoMark size={28} />
          <div className="setup-title">
            <h2>{STEPS[step]}</h2>
            <span className="muted" aria-label="Setup progress">
              Step {step + 1} of {STEPS.length}
            </span>
          </div>
          <button type="button" className="link" onClick={onSkip}>
            Skip setup
          </button>
        </header>
        <ol className="setup-steps" aria-hidden="true">
          {STEPS.map((s, i) => (
            <li key={s} className={i < step ? 'done' : i === step ? 'current' : ''} title={s} />
          ))}
        </ol>
        {step === 0 && (
          <StepBody next={() => go(1)} nextLabel="Get started">
            <p>
              SaralAutomation Studio records and runs tests of your Salesforce org. You click
              through a page in a browser; Studio turns it into steps that keep working when page
              layouts change.
            </p>
            <p className="muted">
              This guide takes about five minutes: a project folder, a connection to your org, and
              your first recorded test.
            </p>
          </StepBody>
        )}
        {step === 1 && (
          <ProjectStep
            project={project}
            onProject={onProject}
            back={() => go(0)}
            next={() => go(2)}
          />
        )}
        {step === 2 && project && (
          <ConnectStep
            root={project.root}
            connection={connection}
            onConnection={setConnection}
            back={() => go(1)}
            next={() => go(3)}
          />
        )}
        {step === 3 && project && (
          <TestStep
            root={project.root}
            connection={connection}
            back={() => go(2)}
            next={() => go(4)}
          />
        )}
        {step === 4 && project && (
          <SyncStep
            root={project.root}
            connection={connection}
            back={() => go(3)}
            next={() => go(5)}
          />
        )}
        {step === 5 && project && (
          <div className="setup-body">
            <p>
              Everything is ready. <strong>Record your first test</strong> opens the New Test dialog
              filled in for a new Lead in the Sales app: press <em>Create</em> and the browser opens
              on the New Lead form, with the Saral Recorder beside it.
            </p>
            <p className="muted">
              In the browser, right-click a field and choose <em>Set value…</em> or{' '}
              <em>Assert value…</em> to add a step. Help → Quick start explains the rest.
            </p>
            <footer>
              <button type="button" onClick={() => go(4)}>
                Back
              </button>
              <span className="spacer" />
              <button
                type="button"
                onClick={() => onFinish({ project, connection, recordFirst: false })}
              >
                Go to Studio
              </button>
              <button
                type="button"
                className="primary"
                autoFocus
                onClick={() => onFinish({ project, connection, recordFirst: true })}
              >
                Record your first test
              </button>
            </footer>
          </div>
        )}
      </div>
    </div>
  );
}

function StepBody(props: {
  children: ReactNode;
  back?: () => void;
  next?: (() => void) | undefined;
  nextLabel?: string;
  nextDisabled?: boolean;
  error?: string | null;
}) {
  return (
    <div className="setup-body">
      {props.children}
      {props.error && (
        <p role="alert" className="error" title={props.error}>
          {plainMessage(props.error)}
        </p>
      )}
      <footer>
        {props.back && (
          <button type="button" onClick={props.back}>
            Back
          </button>
        )}
        <span className="spacer" />
        {props.next && (
          <button
            type="button"
            className="primary"
            disabled={props.nextDisabled}
            onClick={props.next}
          >
            {props.nextLabel ?? 'Next'}
          </button>
        )}
      </footer>
    </div>
  );
}

function ProjectStep(props: {
  project: ProjectSnapshot | null;
  onProject: (p: ProjectSnapshot) => void;
  back: () => void;
  next: () => void;
}) {
  const [name, setName] = useState('My Salesforce tests');
  const [recent, setRecent] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    window.saral
      .recentProjects()
      .then(setRecent)
      .catch(() => setRecent([]));
  }, []);
  const run = (p: Promise<ProjectSnapshot | null>) => {
    setError(null);
    p.then((s) => s && props.onProject(s)).catch((e: unknown) => setError(errText(e)));
  };
  const create = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) run(window.saral.pickAndCreateProject(name.trim()));
  };
  return (
    <StepBody back={props.back} next={props.next} nextDisabled={!props.project} error={error}>
      <p>
        A project is a folder that holds your tests, connections and settings as plain files, so you
        can keep it in Git.
      </p>
      {props.project && (
        <p className="setup-ok" role="status">
          ✓ Project <strong>{props.project.name}</strong> is open.
        </p>
      )}
      <form className="setup-row" onSubmit={create}>
        <label>
          New project name
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" disabled={!name.trim()} title="Choose a folder for the project">
          Create project…
        </button>
      </form>
      <div className="setup-row">
        <button type="button" onClick={() => run(window.saral.pickAndOpenProject())}>
          Open a project folder…
        </button>
        {recent.length > 0 && (
          <select
            aria-label="Recent project"
            value=""
            onChange={(e) => e.target.value && run(window.saral.openProject(e.target.value))}
          >
            <option value="">Recent projects…</option>
            {recent.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        )}
      </div>
    </StepBody>
  );
}

type ConnectWay = 'cli' | 'browser' | 'ownApp';

function ConnectStep(props: {
  root: string;
  connection: string;
  onConnection: (c: string) => void;
  back: () => void;
  next: () => void;
}) {
  const { root, onConnection } = props;
  const [existing, setExisting] = useState<string[]>([]);
  const [way, setWay] = useState<ConnectWay | null>(null);
  const [cli, setCli] = useState<{ version: string | null } | null>(null);
  const [aliases, setAliases] = useState<CliAliasDto[] | null>(null);
  const [alias, setAlias] = useState('');
  const [name, setName] = useState('');
  const [loginUrl, setLoginUrl] = useState<string>(LOGIN_URLS[0].url);
  const [myDomain, setMyDomain] = useState('');
  const [clientId, setClientId] = useState('');
  const [port, setPort] = useState('1717');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cliTry, setCliTry] = useState(0);

  useEffect(() => {
    window.saral
      .listConnections(root)
      .then((cs) => {
        const names = cs.filter((c) => c.connection.auth !== 'web').map((c) => c.connection.name);
        setExisting(names);
        if (!props.connection && names[0]) onConnection(names[0]);
      })
      .catch(() => setExisting([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per project
  }, [root]);

  // The CLI ways need `sf`: check it (and read its aliases) when one is chosen.
  useEffect(() => {
    if (way !== 'cli' && way !== 'browser') return;
    let live = true;
    window.saral
      .cliStatus()
      .then((s) => {
        if (!live) return;
        setCli(s);
        if (s.version && way === 'cli')
          return window.saral.cliAliases().then((a) => {
            if (!live) return;
            setAliases(a);
            const first = a[0]?.alias ?? '';
            setAlias((x) => x || first);
            setName((n) => n || first);
          });
      })
      .catch((e: unknown) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [way, cliTry]);

  const act = async (label: string, fn: () => Promise<string>) => {
    setBusy(label);
    setError(null);
    try {
      const saved = await fn();
      setExisting((xs) => [...new Set([...xs, saved])]);
      onConnection(saved);
      props.next();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };

  const connName = safeName(name) || safeName(alias) || 'MyOrg';
  const url = loginUrl === 'myDomain' ? myDomain.trim() : loginUrl;

  const saveAlias = () =>
    act('alias', async () => {
      const dto = await window.saral.saveConnection(root, {
        connection: { name: connName, auth: 'sfCli', alias },
        secrets: {},
      });
      return dto.connection.name;
    });

  const browserLogin = () =>
    act('login', async () => {
      const a = safeName(alias) || connName;
      const dto = await window.saral.cliLoginWeb(root, { name: connName, alias: a, loginUrl: url });
      return dto.connection.name;
    });

  const ownApp = () =>
    act('ownApp', async () => {
      const dto = await window.saral.saveConnection(root, {
        connection: {
          name: connName,
          auth: 'oauthWeb',
          loginUrl: url,
          clientId: clientId.trim(),
          callbackPort: Number(port) || 1717,
        },
        secrets: {},
      });
      await window.saral.authorizeConnection(root, dto.connection.name);
      return dto.connection.name;
    });

  const cliMissing = cli !== null && cli.version === null;

  return (
    <StepBody
      back={props.back}
      next={existing.includes(props.connection) && !busy ? props.next : undefined}
      nextLabel={`Use ${props.connection}`}
      error={error}
    >
      <p>Studio needs to sign in to your Salesforce org to read its fields and run tests.</p>
      {existing.length > 0 && (
        <label className="setup-row">
          This project already has a connection:
          <select
            aria-label="Existing connection"
            value={props.connection}
            onChange={(e) => onConnection(e.target.value)}
          >
            {existing.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      )}
      <div className="setup-choices" role="radiogroup" aria-label="How to connect">
        <ChoiceCard
          checked={way === 'browser'}
          onSelect={() => {
            if (way !== 'browser') setCli(null);
            setWay('browser');
          }}
          title="Browser login"
          text="Sign in to Salesforce in your browser, as you always do. Studio keeps the sign-in through the Salesforce CLI; no password is stored in the project."
        />
        <ChoiceCard
          checked={way === 'cli'}
          onSelect={() => {
            if (way !== 'cli') setCli(null);
            setWay('cli');
          }}
          title="Salesforce CLI alias"
          text="You already use the Salesforce CLI (sf) and have logged in to the org. Pick its alias."
        />
      </div>
      {(way === 'cli' || way === 'browser') && cli === null && (
        <p className="muted" role="status">
          Looking for the Salesforce CLI…
        </p>
      )}
      {(way === 'cli' || way === 'browser') && cliMissing && (
        <div className="setup-note" role="note" aria-label="Salesforce CLI missing">
          <p>
            The Salesforce CLI is not installed. Install it with{' '}
            <code>npm install -g @salesforce/cli</code> (or the installer from Salesforce), then
            check again.
          </p>
          <button
            type="button"
            onClick={() => {
              setCli(null);
              setCliTry((n) => n + 1);
            }}
          >
            Check again
          </button>
        </div>
      )}
      {way === 'cli' && cli?.version && (
        <div className="setup-form">
          {aliases && aliases.length === 0 ? (
            <p className="muted">
              The Salesforce CLI has no aliases yet. Use <em>Browser login</em> instead.
            </p>
          ) : (
            <label>
              Alias
              <select
                aria-label="Salesforce CLI alias"
                value={alias}
                onChange={(e) => {
                  setAlias(e.target.value);
                  setName(e.target.value);
                }}
              >
                {(aliases ?? []).map((a) => (
                  <option key={a.alias} value={a.alias}>
                    {a.alias} ({a.username})
                  </option>
                ))}
              </select>
            </label>
          )}
          <NameField value={name} onChange={setName} />
          <button
            type="button"
            className="primary"
            disabled={!alias || busy !== null}
            onClick={() => void saveAlias()}
          >
            {busy === 'alias' ? 'Saving…' : 'Save connection'}
          </button>
        </div>
      )}
      {(way === 'browser' || way === 'ownApp') && !(way === 'browser' && cliMissing) && (
        <div className="setup-form">
          <LoginUrlField
            value={loginUrl}
            onChange={setLoginUrl}
            myDomain={myDomain}
            onMyDomain={setMyDomain}
          />
          {way === 'browser' && (
            <label>
              Alias for the Salesforce CLI
              <input
                aria-label="New alias"
                placeholder="my-org"
                value={alias}
                onChange={(e) => {
                  setAlias(e.target.value);
                  if (!name || name === alias) setName(e.target.value);
                }}
              />
            </label>
          )}
          {way === 'ownApp' && (
            <>
              <label>
                Client id of your External Client App
                <input
                  aria-label="Client id"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                />
              </label>
              <label>
                Callback port
                <input
                  aria-label="Callback port"
                  inputMode="numeric"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                />
              </label>
              <p className="muted">
                The app needs the callback <code>http://localhost:{port || '1717'}/callback</code>.
                Step by step: docs/connections-setup.md, “Creating the External Client App”.
              </p>
            </>
          )}
          <NameField value={name} onChange={setName} />
          {busy === 'login' ? (
            <div className="setup-row" role="status" aria-label="Browser login">
              <span>Waiting for you to sign in in the browser…</span>
              <button type="button" onClick={() => void window.saral.cliLoginCancel()}>
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={
                busy !== null ||
                !url ||
                (way === 'browser' && !safeName(alias) && !safeName(name)) ||
                (way === 'ownApp' && !clientId.trim())
              }
              onClick={() => void (way === 'browser' ? browserLogin() : ownApp())}
            >
              {busy === 'ownApp' ? 'Waiting for the browser…' : 'Sign in in the browser'}
            </button>
          )}
        </div>
      )}
      {way !== 'ownApp' && (
        <button type="button" className="link" onClick={() => setWay('ownApp')}>
          Use my own connected app
        </button>
      )}
    </StepBody>
  );
}

function ChoiceCard(props: {
  checked: boolean;
  onSelect: () => void;
  title: string;
  text: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={props.checked}
      className={`setup-choice${props.checked ? ' selected' : ''}`}
      onClick={props.onSelect}
    >
      <strong>{props.title}</strong>
      <span className="muted">{props.text}</span>
    </button>
  );
}

function NameField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label>
      Connection name (how tests refer to this org)
      <input
        aria-label="Connection name"
        placeholder="MyOrg"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function LoginUrlField(props: {
  value: string;
  onChange: (v: string) => void;
  myDomain: string;
  onMyDomain: (v: string) => void;
}) {
  return (
    <>
      <label>
        Org type
        <select
          aria-label="Login URL"
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
        >
          {LOGIN_URLS.map((l) => (
            <option key={l.url} value={l.url}>
              {l.label} ({l.url.replace('https://', '')})
            </option>
          ))}
          <option value="myDomain">My Domain URL…</option>
        </select>
      </label>
      {props.value === 'myDomain' && (
        <label>
          My Domain URL
          <input
            aria-label="My Domain URL"
            placeholder="https://yourcompany.my.salesforce.com"
            value={props.myDomain}
            onChange={(e) => props.onMyDomain(e.target.value)}
          />
        </label>
      )}
    </>
  );
}

function TestStep(props: { root: string; connection: string; back: () => void; next: () => void }) {
  const [org, setOrg] = useState<OrgInfoDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    window.saral
      .testConnection(props.root, props.connection)
      .then((o) => live && setOrg(o))
      .catch((e: unknown) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [props.root, props.connection, n]);
  return (
    <StepBody back={props.back} next={org ? props.next : undefined} error={error}>
      <p>
        Checking that Studio can sign in with <strong>{props.connection}</strong>.
      </p>
      {!org && !error && (
        <p className="muted" role="status">
          Connecting…
        </p>
      )}
      {org && (
        <dl className="setup-org" aria-label="Org">
          <dt>Org</dt>
          <dd>
            {org.orgName} ({org.orgId})
          </dd>
          <dt>User</dt>
          <dd>{org.username}</dd>
          <dt>Address</dt>
          <dd>{org.instanceUrl}</dd>
          <dt>API version</dt>
          <dd>{org.apiVersion}</dd>
        </dl>
      )}
      {error && (
        <button
          type="button"
          onClick={() => {
            setOrg(null);
            setError(null);
            setN((x) => x + 1);
          }}
        >
          Try again
        </button>
      )}
    </StepBody>
  );
}

type SyncPhase = 'idle' | 'objects' | 'fields' | 'apps' | 'done';

function SyncStep(props: { root: string; connection: string; back: () => void; next: () => void }) {
  const { root, connection } = props;
  const [phase, setPhase] = useState<SyncPhase>('idle');
  const [progress, setProgress] = useState<WarmUpProgressDto | null>(null);
  const [apps, setApps] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(
    () =>
      window.saral.onMetadataProgress((e) => {
        if (e.root === root && e.conn === connection) setProgress(e.progress);
      }),
    [root, connection],
  );

  const sync = async () => {
    setError(null);
    setProgress(null);
    try {
      setPhase('objects');
      await window.saral.reloadMetadata(root, connection, 'all');
      setPhase('fields');
      setProgress(await window.saral.warmUpMetadata(root, connection, [...SYNC_OBJECTS]));
      setPhase('apps');
      setApps((await window.saral.metadataComponents(root, connection, 'app')).length);
      setPhase('done');
    } catch (e) {
      setError(errText(e));
      setPhase('idle');
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start once on entering the step
  }, []);

  const total = SYNC_OBJECTS.length + 2;
  const value =
    phase === 'idle'
      ? 0
      : phase === 'objects'
        ? 0
        : phase === 'fields'
          ? 1 + (progress?.done ?? 0)
          : phase === 'apps'
            ? total - 1
            : total;
  const text =
    phase === 'objects'
      ? 'Reading the list of objects…'
      : phase === 'fields'
        ? `Reading fields and layouts${progress?.current ? `: ${progress.current}` : '…'} (${progress?.done ?? 0} of ${SYNC_OBJECTS.length})`
        : phase === 'apps'
          ? 'Reading apps…'
          : phase === 'done'
            ? `Done: ${SYNC_OBJECTS.length} objects and ${apps ?? 0} apps are in the Metadata Cache.`
            : '';
  return (
    <StepBody back={props.back} next={phase === 'done' ? props.next : undefined} error={error}>
      <p>
        Sync Metadata copies the org’s objects, fields, layouts and apps into the Metadata Cache on
        this computer. Studio uses it to name fields in steps and to find them on the page.
      </p>
      <progress aria-label="Sync Metadata progress" max={total} value={value} />
      <p className="muted" role="status">
        {text}
      </p>
      {progress && progress.errors.length > 0 && (
        <ul className="error" aria-label="Sync problems">
          {progress.errors.map((e) => (
            <li key={e.object}>
              {e.object}: {plainMessage(e.message)}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <button type="button" onClick={() => void sync()}>
          Try again
        </button>
      )}
    </StepBody>
  );
}
