import { cp, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { BuilderSession, currentUserId, flattenResults, id15 } from '@saral/engine';
import { MemorySecretStore, connect, openMetadataService } from '@saral/metadata';
import { saveFile } from '@saral/model/node';
import { builtinRegistry, runTest } from '@saral/steps';
import { connectionFromEnv } from './env';

/**
 * F025 Run as user: a connection "Dev admin → standard user" opens the Saral Recorder as that user,
 * and a Lead created by a test through that connection has CreatedById = that user (checked with
 * sf.query through the admin connection). Needs "Administrators Can Log in as Any User" in the org
 * and an active Standard User (or SARAL_SF_RUN_AS_USER = a username).
 */
const conn = connectionFromEnv();
const headless = process.env['SARAL_E2E_HEADED'] !== '1';

test('Run as user: Saral Recorder and a test run sign in as a standard user', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(420_000);
  const secrets = new MemorySecretStore();
  const admin = { ...conn, name: 'AdminDev' };
  const { conn: api } = await connect(admin, secrets);
  const wanted = process.env['SARAL_SF_RUN_AS_USER'];
  const users = await api.query<{ Id: string; Username: string }>(
    wanted
      ? `SELECT Id, Username FROM User WHERE Username = '${wanted.replace(/'/g, "\\'")}' AND IsActive = true`
      : "SELECT Id, Username FROM User WHERE IsActive = true AND UserType = 'Standard' AND Profile.Name = 'Standard User' LIMIT 1",
  );
  const user = users.records[0];
  test.skip(!user, 'No active Standard User in the org (or set SARAL_SF_RUN_AS_USER)');
  if (!user) return;

  const root = await mkdtemp(join(tmpdir(), 'saral-runas-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  await saveFile(root, 'connections/AdminDev.yaml', 'connection', admin);
  const asUser = {
    name: 'AsStandardUser',
    auth: 'runAs' as const,
    runAs: { via: 'AdminDev', user: user.Username },
  };
  await saveFile(root, 'connections/AsStandardUser.yaml', 'connection', asUser);

  // 1. The Saral Recorder opens as that user.
  const { service } = await openMetadataService(admin, secrets, { projectRoot: root });
  const recorder = await BuilderSession.start({
    connection: {
      ...asUser,
      loginUrl: 'https://login.salesforce.com',
      apiVersion: admin.apiVersion,
      ui: 'lightning' as const,
    },
    resolveConnection: async (n) => {
      if (n !== 'AdminDev') throw new Error(n);
      return admin;
    },
    secrets,
    projectRoot: root,
    registry: builtinRegistry(),
    userDataDir: join(root, '.profiles', 'AsStandardUser'),
    metadata: service,
    outDir: join(root, 'results', 'builder'),
    headless,
    onDraft: () => undefined,
  });
  try {
    expect(id15((await currentUserId(recorder.browser.page)) ?? '')).toBe(id15(user.Id));
  } finally {
    await recorder.close();
    service.cache.close();
  }

  // 2. A test run through the Run as user connection creates the Lead as that user.
  const rel = 'tests/lead/RunAs.test.yaml';
  await saveFile(root, rel, 'test', {
    id: 't_runas',
    name: 'Run as standard user',
    steps: [
      { id: 's_ra01', type: 'ui.connect', connection: 'AsStandardUser' },
      {
        id: 's_ra02',
        type: 'setValues',
        values: [{ name: 'lastName', expr: 'RunAs {UniqueId()}' }],
      },
      {
        id: 's_ra03',
        type: 'ui.navigate',
        connection: 'AsStandardUser',
        to: { kind: 'new', object: 'Lead' },
      },
      {
        id: 's_ra04',
        type: 'ui.pageContext',
        connection: 'AsStandardUser',
        page: { kind: 'sfRecord', object: 'Lead', mode: 'new' },
        steps: [
          {
            id: 's_ra05',
            type: 'ui.action',
            target: { kind: 'sfField', object: 'Lead', field: 'LastName' },
            interaction: 'set',
            value: { type: 'text', expr: '{lastName}' },
          },
          {
            id: 's_ra06',
            type: 'ui.action',
            target: { kind: 'sfField', object: 'Lead', field: 'Company' },
            interaction: 'set',
            value: { type: 'text', expr: 'Run As Co' },
          },
          {
            id: 's_ra07',
            type: 'ui.action',
            target: { kind: 'sfButton', object: 'Lead', name: 'SaveEdit' },
            interaction: 'click',
            options: { saveTo: 'leadId' },
          },
        ],
      },
      {
        id: 's_ra08',
        type: 'sf.query',
        connection: 'AdminDev',
        soql: "SELECT Id, CreatedById FROM Lead WHERE Id = '{leadId}'",
        options: { saveTo: 'rows' },
      },
      {
        id: 's_ra09',
        type: 'assert',
        actual: '{Substring(rows.0.CreatedById, 0, 15)}',
        op: 'equals',
        expected: id15(user.Id),
        message: 'Lead created by the Run as user',
      },
    ],
  });
  let leadId: unknown;
  try {
    const result = await runTest(join(root, rel), 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless,
      outDir: join(root, 'results', 'run'),
    });
    leadId = result.variables['leadId'];
    const failures = flattenResults(result.steps)
      .filter((s) => s.status === 'failed')
      .map((s) => `${s.id} ${s.label}: ${s.error?.message}`);
    expect(failures).toEqual([]);
    expect(result.status).toBe('passed');
    expect(leadId).toMatch(/^00Q/);
  } finally {
    if (typeof leadId === 'string')
      await api
        .sobject('Lead')
        .destroy(leadId)
        .catch(() => undefined);
  }
});
