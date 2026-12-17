/** The five steps of a first test, shown on the Welcome screen (M13a). */
export const GETTING_STARTED: readonly { title: string; text: string }[] = [
  {
    title: 'Connect',
    text: 'Open or create a project, then add a Salesforce connection (Connections → Add connection).',
  },
  {
    title: 'Sync Metadata',
    text: 'Metadata Explorer → Sync Metadata reads the org’s objects, fields, layouts and apps.',
  },
  {
    title: 'New Test',
    text: 'Name the test, pick a folder, the connection, the app and a start page such as Lead · New.',
  },
  {
    title: 'Record',
    text: 'The browser opens on the left and the Saral Recorder on the right: right-click a field to add a step.',
  },
  {
    title: 'Run',
    text: 'Run test (or Run from here) in the Recorder, or Run in Studio; results and reports open in the Run view.',
  },
];

/** Getting started: Connect → Sync Metadata → New Test → Record → Run. */
export function GettingStarted() {
  return (
    <section className="getting-started" aria-label="Getting started">
      <h2>Getting started</h2>
      <ol>
        {GETTING_STARTED.map((s) => (
          <li key={s.title}>
            <strong>{s.title}</strong>
            <span className="muted">{s.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
