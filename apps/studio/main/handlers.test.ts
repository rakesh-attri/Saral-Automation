import { MemorySecretStore, MetadataCache } from '@saral/metadata';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandlers } from './handlers';
import { bridgeChannels, createBridge } from '../shared/ipc';

const info = {
  name: 'SaralAutomation Studio',
  version: '0.0.0',
  platform: 'test',
  versions: { electron: '1', chrome: '1', node: '1' },
};
const SAMPLE = resolve(import.meta.dirname, '../../../fixtures/sample-project');
const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('IPC handlers', () => {
  it('handles every channel the bridge exposes', () => {
    const handlers = createHandlers({ getAppInfo: () => info });
    for (const channel of Object.values(bridgeChannels)) {
      expect(typeof handlers[channel]).toBe('function');
    }
  });

  it('returns app info and pong', async () => {
    const handlers = createHandlers({ getAppInfo: () => info });
    expect(await handlers['app:getInfo']()).toEqual(info);
    expect(await handlers['app:ping']('hi')).toBe('pong: hi');
  });

  it('opens the sample project and reads its Lead test', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    const h = createHandlers({ getAppInfo: () => info, recent: { list: async () => [], add } });
    const snap = await h['project:open'](SAMPLE);
    expect(snap.name).toBe('Sample Project');
    expect(snap.errors).toEqual([]);
    expect(snap.files.map((f) => f.path)).toContain('tests/lead/CreateLead.test.yaml');
    expect(add).toHaveBeenCalledWith(SAMPLE);
    const r = await h['project:readTest'](SAMPLE, 'tests/lead/CreateLead.test.yaml');
    expect(r.ok && r.test.name).toBe('Create Lead');
  });

  it('stores Password variable values in the keychain only', async () => {
    const secrets = new MemorySecretStore();
    const h = createHandlers({ getAppInfo: () => info, connections: { secrets } });
    await h['secret:setPassword']('LeadPortal', 's3cret');
    expect(await secrets.get('variables', 'LeadPortal')).toBe('s3cret');
    expect(await h['secret:passwordStatus'](['LeadPortal', 'Other'])).toEqual({
      LeadPortal: true,
      Other: false,
    });
    await h['secret:deletePassword']('LeadPortal');
    expect(await secrets.get('variables', 'LeadPortal')).toBeNull();
    await expect(h['secret:setPassword']('bad key', 'x')).rejects.toThrow();
    await expect(h['secret:setPassword']('Ok', '')).rejects.toThrow(/value/);
  });

  it('Validate Project reports the fixture problems with file and step id; sample is clean', async () => {
    const root = await mkdtemp(join(tmpdir(), 'saral-validate-'));
    await cp(resolve(import.meta.dirname, '../../../fixtures/validate-project'), root, {
      recursive: true,
    });
    // A Metadata Cache that knows Lead (Company, LastName), as Sync Metadata would leave it.
    const cache = new MetadataCache(join(root, '.saral', 'cache', '00D000000000001.db'));
    cache.putObject({
      apiName: 'Lead',
      label: 'Lead',
      labelPlural: 'Leads',
      keyPrefix: '00Q',
      custom: false,
      createable: true,
      updateable: true,
      nameFields: [],
      defaultRecordTypeId: null,
      eTag: null,
      recordTypes: [],
      fields: ['Company', 'LastName'].map((apiName) => ({
        apiName,
        label: apiName,
        dataType: 'String',
        length: 80,
        precision: null,
        scale: null,
        required: false,
        createable: true,
        updateable: true,
        calculated: false,
        custom: false,
        nameField: false,
        referenceTo: [],
        relationshipName: null,
        controllerName: null,
        inlineHelpText: null,
      })),
    });
    cache.close();
    const h = createHandlers({ getAppInfo: () => info });
    const problems = await h['project:validate'](root);
    expect(problems.map((p) => [p.path, p.stepId, p.kind])).toEqual([
      ['tests/lead/Problems.test.yaml', 's_0b02', 'connection'],
      ['tests/lead/Problems.test.yaml', 's_0b04', 'field'],
    ]);
    expect(await h['project:validate'](SAMPLE)).toEqual([]);
  });

  it('Find Usages searches saved tests, and open tests as edited', async () => {
    const h = createHandlers({ getAppInfo: () => info });
    const rel = 'tests/lead/CreateLead.test.yaml';
    const q = { kind: 'field', object: 'Lead', field: 'Company' } as const;
    // The sample's API test (LeadRowsApi) sets Company too: keep CreateLead's usages.
    const saved = (await h['project:findUsages'](SAMPLE, q)).filter((u) => u.path === rel);
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.every((u) => u.stepId)).toBe(true);
    const conn = await h['project:findUsages'](SAMPLE, { kind: 'connection', name: 'AdminDev' });
    expect(conn.some((u) => u.stepId === 's_1a00')).toBe(true);
    // Unsaved edit: delete the first usage; the search follows the open document.
    await h['doc:open'](SAMPLE, rel);
    await h['doc:apply'](SAMPLE, rel, { kind: 'delete', ids: [saved[0]?.stepId] });
    const edited = await h['project:findUsages'](SAMPLE, q);
    expect(edited.map((u) => u.stepId)).not.toContain(saved[0]?.stepId);
    await h['doc:discard'](SAMPLE, rel);
    await expect(
      h['project:findUsages'](SAMPLE, { kind: 'field', object: '', field: 'x' } as never),
    ).rejects.toThrow();
  });

  it('previews a data file and refuses paths outside the project', async () => {
    const root = await mkdtemp(join(tmpdir(), 'saral-data-'));
    temps.push(root);
    await mkdir(join(root, 'data'), { recursive: true });
    await writeFile(join(root, 'data', 'leads.csv'), 'LastName,Company\nAda,M8 A\nBob,M8 B\n');
    const h = createHandlers({ getAppInfo: () => info });
    expect(await h['data:preview'](root, 'data/leads.csv', null)).toEqual({
      sheets: [],
      sheet: null,
      columns: ['LastName', 'Company'],
      rows: [
        { LastName: 'Ada', Company: 'M8 A' },
        { LastName: 'Bob', Company: 'M8 B' },
      ],
      total: 2,
    });
    await expect(h['data:preview'](root, '../x.csv', null)).rejects.toThrow(/outside the project/);
  });

  it('refuses to read outside the project or non-test files', async () => {
    const h = createHandlers({ getAppInfo: () => info });
    await expect(h['project:readTest'](SAMPLE, '../../package.json')).rejects.toThrow();
    await expect(h['project:readTest'](SAMPLE, 'saral.project.yaml')).rejects.toThrow();
  });

  it('creates a project in the picked folder; cancel returns null', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'saral-studio-'));
    temps.push(parent);
    const h = createHandlers({ getAppInfo: () => info, pickDirectory: async () => parent });
    const snap = await h['project:pickAndCreate']('My Proj');
    expect(snap?.root).toBe(join(parent, 'My Proj'));
    expect(snap?.files.map((f) => f.kind)).toEqual(
      expect.arrayContaining(['project', 'environment']),
    );
    const cancel = createHandlers({ getAppInfo: () => info, pickDirectory: async () => null });
    expect(await cancel['project:pickAndOpen']()).toBeNull();
    await expect(h['project:pickAndCreate']('../evil')).rejects.toThrow();
  });
});

describe('createBridge', () => {
  it('routes bridge methods to their channels', async () => {
    const invoke = vi.fn().mockResolvedValue('pong: x');
    const bridge = createBridge(invoke);
    await expect(bridge.ping('x')).resolves.toBe('pong: x');
    expect(invoke).toHaveBeenCalledWith('app:ping', 'x');
  });
});

describe('connection handlers', () => {
  async function tempProject() {
    const { createProject } = await import('@saral/model/node');
    const dir = await mkdtemp(join(tmpdir(), 'saral-conn-'));
    temps.push(dir);
    await createProject(dir, 'P');
    return dir;
  }

  it('saves YAML without secrets, stores secrets in the keychain, renames and deletes', async () => {
    const { MemorySecretStore } = await import('@saral/metadata');
    const { readFile } = await import('node:fs/promises');
    const secrets = new MemorySecretStore();
    const h = createHandlers({ getAppInfo: () => info, connections: { secrets } });
    const root = await tempProject();
    const saved = await h['connection:save'](root, {
      connection: { name: 'Dev', auth: 'oauthWeb', clientId: 'CID' },
      secrets: { refreshToken: 'hunter2', clientSecret: 'TOK' },
    });
    expect(saved.storedSecrets).toEqual(['refreshToken', 'clientSecret']);
    const yaml = await readFile(join(root, 'connections/Dev.yaml'), 'utf8');
    expect(yaml).not.toContain('hunter2');
    expect(yaml).not.toContain('TOK');

    await h['connection:save'](root, {
      connection: { name: 'Dev2', auth: 'oauthWeb', clientId: 'CID' },
      secrets: {},
      previousName: 'Dev',
    });
    expect(await secrets.get('Dev2', 'refreshToken')).toBe('hunter2');
    expect(await secrets.get('Dev', 'refreshToken')).toBeNull();
    expect((await h['connection:list'](root)).map((c) => c.path)).toEqual([
      'connections/Dev2.yaml',
    ]);

    await h['connection:delete'](root, 'Dev2');
    expect(await h['connection:list'](root)).toEqual([]);
    expect(secrets.data.size).toBe(0);
  });

  it('rejects secrets inside the connection object', async () => {
    const h = createHandlers({ getAppInfo: () => info });
    const root = await tempProject();
    await expect(
      h['connection:save'](root, {
        connection: { name: 'X', auth: 'oauthWeb', clientId: 'C', clientSecret: 'leak' },
        secrets: {},
      }),
    ).rejects.toThrow();
  });

  it('test and openBrowser go through the injected connector and launcher', async () => {
    const { MemorySecretStore } = await import('@saral/metadata');
    const session = {
      instanceUrl: 'https://acme.my.salesforce.com',
      accessToken: 'AT',
      apiVersion: '62.0',
    };
    const fakeConn = {
      instanceUrl: session.instanceUrl,
      identity: async () => ({ organization_id: '00D1', username: 'u@x' }),
      query: async () => ({ records: [{ Name: 'Acme' }] }),
    };
    const launchBrowser = vi.fn().mockResolvedValue('/lightning/page/home');
    const h = createHandlers({
      getAppInfo: () => info,
      connections: {
        secrets: new MemorySecretStore(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- minimal jsforce fake
        connect: async () => ({ session, conn: fakeConn as any }),
        launchBrowser,
      },
    });
    const root = await tempProject();
    await h['connection:save'](root, {
      connection: { name: 'Dev', auth: 'sfCli', alias: 'saral-dev' },
      secrets: {},
    });
    expect(await h['connection:test'](root, 'Dev')).toEqual({
      orgName: 'Acme',
      orgId: '00D1',
      username: 'u@x',
      apiVersion: '62.0',
      instanceUrl: session.instanceUrl,
    });
    expect(await h['connection:openBrowser'](root, 'Dev')).toEqual({ url: '/lightning/page/home' });
    expect(launchBrowser).toHaveBeenLastCalledWith(session, 'Dev', {});
    // The project's Browser permissions reach the Metadata Explorer browser.
    const { loadFile, saveFile } = await import('@saral/model/node');
    const project = await loadFile(root, 'saral.project.yaml', 'project');
    const permissions = {
      notifications: 'allow',
      geolocation: 'block',
      clipboard: 'ask',
      camera: 'ask',
      microphone: 'ask',
    } as const;
    await saveFile(root, 'saral.project.yaml', 'project', {
      ...project,
      browser: { ...project.browser, permissions },
    });
    await h['connection:openBrowser'](root, 'Dev');
    expect(launchBrowser).toHaveBeenLastCalledWith(session, 'Dev', { permissions });
  });
});

describe('Run as user handlers', () => {
  it('tests through the admin connection and reports the user it signs in as', async () => {
    const { createProject } = await import('@saral/model/node');
    const { MemorySecretStore } = await import('@saral/metadata');
    const root = await mkdtemp(join(tmpdir(), 'saral-runas-'));
    temps.push(root);
    await createProject(root, 'P');
    const session = {
      instanceUrl: 'https://acme.my.salesforce.com',
      accessToken: 'AT',
      apiVersion: '62.0',
    };
    const fakeConn = {
      instanceUrl: session.instanceUrl,
      identity: async () => ({ organization_id: '00D1', username: 'admin@acme.dev' }),
      query: async (q: string) => ({
        records: q.includes('FROM User')
          ? [{ Id: '005000000000002AAA', Username: 'sales@acme.dev', IsActive: true }]
          : [{ Id: '00D1', Name: 'Acme' }],
      }),
    };
    const connectSpy = vi.fn(async () => ({ session, conn: fakeConn }));
    const launchBrowser = vi.fn().mockResolvedValue('/lightning/page/home');
    const h = createHandlers({
      getAppInfo: () => info,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- minimal jsforce fake
      connections: { secrets: new MemorySecretStore(), connect: connectSpy as any, launchBrowser },
    });
    await h['connection:save'](root, {
      connection: { name: 'AdminDev', auth: 'sfCli', alias: 'saral-dev' },
      secrets: {},
    });
    await h['connection:save'](root, {
      connection: {
        name: 'AsSales',
        auth: 'runAs',
        runAs: { via: 'AdminDev', user: 'sales@acme.dev' },
      },
      secrets: {},
    });
    expect(await h['connection:test'](root, 'AsSales')).toMatchObject({
      orgName: 'Acme',
      username: 'sales@acme.dev',
    });
    expect((connectSpy.mock.calls[0] as unknown as [{ name: string }])[0].name).toBe('AdminDev');
    await h['connection:openBrowser'](root, 'AsSales');
    expect(launchBrowser).toHaveBeenCalledWith(session, 'AsSales', {
      runAs: {
        admin: { session, conn: fakeConn },
        target: { orgId: '00D1', userId: '005000000000002AAA', username: 'sales@acme.dev' },
      },
    });
  });
});

describe('environment override handlers', () => {
  it('saves, validates, renames with the connection and clears overrides', async () => {
    const { createProject, loadFile } = await import('@saral/model/node');
    const root = await mkdtemp(join(tmpdir(), 'saral-envo-'));
    temps.push(root);
    await createProject(root, 'P');
    const h = createHandlers({ getAppInfo: () => info });
    await h['connection:save'](root, {
      connection: { name: 'Cli', auth: 'sfCli', alias: 'saral-dev' },
      secrets: {},
    });
    const [dev] = await h['environment:list'](root);
    expect(dev?.path).toBe('environments/dev.yaml');

    const saved = await h['environment:saveOverride'](root, 'environments/dev.yaml', 'Cli', {
      alias: 'saral-uat',
      loginUrl: '',
    });
    expect(saved.environment.overrides).toEqual({ Cli: { alias: 'saral-uat' } });
    // A key that does not fit sfCli is refused before anything is written.
    await expect(
      h['environment:saveOverride'](root, 'environments/dev.yaml', 'Cli', { username: 'u@x' }),
    ).rejects.toThrow(/sfCli/);

    await h['connection:save'](root, {
      connection: { name: 'Cli2', auth: 'sfCli', alias: 'saral-dev' },
      secrets: {},
      previousName: 'Cli',
    });
    expect((await loadFile(root, 'environments/dev.yaml', 'environment')).overrides).toEqual({
      Cli2: { alias: 'saral-uat' },
    });

    const cleared = await h['environment:saveOverride'](
      root,
      'environments/dev.yaml',
      'Cli2',
      null,
    );
    expect(cleared.environment.overrides).toBeUndefined();
  });
});

describe('metadata handlers', () => {
  it('opens one service per connection, warms up project objects and serves lookups', async () => {
    const { MetadataCache, MetadataService } = await import('@saral/metadata');
    const get = vi.fn(async (path: string) => {
      if (path === '/ui-api/object-info/Lead')
        return {
          apiName: 'Lead',
          label: 'Lead',
          labelPlural: 'Leads',
          defaultRecordTypeId: '012000000000000AAA',
          fields: { Status: { apiName: 'Status', label: 'Lead Status', dataType: 'Picklist' } },
        };
      if (path.startsWith('/ui-api/object-info/Lead/picklist-values/'))
        return { picklistFieldValues: {} };
      throw new Error(`unexpected ${path}`);
    });
    const api = { get, toolingQuery: vi.fn(), query: vi.fn() };
    const open = vi.fn(async () => ({
      service: new MetadataService(new MetadataCache(':memory:'), async () => api as never),
      org: { orgId: '00D1', orgName: 'Acme', username: 'u', apiVersion: '62.0', instanceUrl: 'x' },
    }));
    const emit = vi.fn();
    const h = createHandlers({
      getAppInfo: () => info,
      metadata: { secrets: new (await import('@saral/metadata')).MemorySecretStore(), open, emit },
    });
    const status = await h['metadata:status'](SAMPLE, 'AdminDev');
    expect(status.orgName).toBe('Acme');
    const obj = await h['metadata:object'](SAMPLE, 'AdminDev', 'Lead');
    expect(obj.fields[0]?.label).toBe('Lead Status');
    await vi.waitFor(() =>
      expect(emit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          conn: 'AdminDev',
          progress: expect.objectContaining({ done: 1 }),
        }),
      ),
    );
    expect(await h['metadata:search'](SAMPLE, 'AdminDev', 'status')).toHaveLength(1);
    expect(open).toHaveBeenCalledTimes(1);
    await expect(h['metadata:status'](SAMPLE, 'Nope')).rejects.toThrow('not found');
  });
});
