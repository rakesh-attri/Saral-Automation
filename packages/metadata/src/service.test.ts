import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MASTER_RECORD_TYPE_ID, type TestCase } from '@saral/model';
import {
  MetadataCache,
  MetadataService,
  cachePath,
  normalizeLayout,
  normalizeObjectInfo,
  objectsUsedBy,
  sfApiFromConnection,
  syncLanguage,
  type SfApi,
} from './index';

const RT = MASTER_RECORD_TYPE_ID;

const leadInfo = (eTag = 'e1') => ({
  apiName: 'Lead',
  label: 'Lead',
  labelPlural: 'Leads',
  keyPrefix: '00Q',
  createable: true,
  updateable: true,
  nameFields: ['FirstName', 'LastName'],
  defaultRecordTypeId: RT,
  eTag,
  fields: {
    Status: {
      apiName: 'Status',
      label: 'Lead Status',
      dataType: 'Picklist',
      length: 255,
      required: true,
      createable: true,
      updateable: true,
    },
    OwnerId: {
      apiName: 'OwnerId',
      label: 'Owner ID',
      dataType: 'Reference',
      referenceToInfos: [{ apiName: 'User' }, { apiName: 'Group' }],
      relationshipName: 'Owner',
    },
    Company: { apiName: 'Company', label: 'Company', dataType: 'String', required: true },
  },
  recordTypeInfos: {
    [RT]: {
      recordTypeId: RT,
      name: 'Master',
      master: true,
      available: true,
      defaultRecordTypeMapping: true,
    },
  },
});

const leadPicklists = {
  picklistFieldValues: {
    Status: {
      controllerValues: {},
      defaultValue: { value: 'Open - Not Contacted' },
      values: [
        { value: 'Open - Not Contacted', label: 'Open - Not Contacted', validFor: [] },
        { value: 'Working - Contacted', label: 'Working - Contacted', validFor: [] },
      ],
    },
  },
};

const leadLayout = {
  id: '00h000000000001',
  sections: [
    {
      id: 's1',
      heading: 'Lead Information',
      useHeading: true,
      columns: 2,
      layoutRows: [
        {
          layoutItems: [
            {
              label: 'Name',
              required: true,
              editableForNew: true,
              editableForUpdate: true,
              layoutComponents: [
                { apiName: 'FirstName', componentType: 'Field' },
                { apiName: 'LastName', componentType: 'Field' },
              ],
            },
            {
              label: '',
              layoutComponents: [{ apiName: null, componentType: 'EmptySpace' }],
            },
          ],
        },
      ],
    },
  ],
};

function fakeApi(routes: Record<string, unknown>): SfApi & { get: ReturnType<typeof vi.fn> } {
  const get = vi.fn(async (path: string) => {
    const key = Object.keys(routes).find((k) => path.startsWith(k));
    if (!key) throw new Error(`unexpected GET ${path}`);
    return routes[key];
  });
  return {
    get,
    toolingQuery: vi.fn(async () => []),
    query: vi.fn(async () => []),
  } as unknown as SfApi & { get: ReturnType<typeof vi.fn> };
}

describe('normalizers', () => {
  it('flattens object-info fields, lookups and record types', () => {
    const o = normalizeObjectInfo(leadInfo());
    const owner = o.fields.find((f) => f.apiName === 'OwnerId');
    expect(owner?.referenceTo).toEqual(['User', 'Group']);
    expect(owner?.relationshipName).toBe('Owner');
    expect(o.fields.find((f) => f.apiName === 'Status')?.required).toBe(true);
    expect(o.recordTypes).toEqual([
      { id: RT, name: 'Master', master: true, available: true, defaultForUser: true },
    ]);
  });

  it('keeps field components only and uses editableForNew in Create mode', () => {
    const l = normalizeLayout(leadLayout, 'Lead', 'Create', RT);
    expect(l.sections[0]?.heading).toBe('Lead Information');
    expect(l.sections[0]?.rows[0]?.[0]).toEqual({
      label: 'Name',
      fields: ['FirstName', 'LastName'],
      required: true,
      editable: true,
    });
    expect(l.sections[0]?.rows[0]?.[1]?.fields).toEqual([]);
  });
});

describe('MetadataService + cache', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'saral-md-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const routes = {
    '/sobjects': {
      sobjects: [
        {
          name: 'Lead',
          label: 'Lead',
          labelPlural: 'Leads',
          keyPrefix: '00Q',
          custom: false,
          layoutable: true,
          queryable: true,
        },
      ],
    },
    [`/ui-api/object-info/Lead/picklist-values/${RT}`]: leadPicklists,
    '/ui-api/object-info/Lead': leadInfo(),
    '/ui-api/layout/Lead?layoutType=Full&mode=Create': leadLayout,
  };

  it('loads lazily, then serves from the SQLite file without calling the API', async () => {
    const file = cachePath(dir, '00D000000000001');
    const api = fakeApi(routes);
    const svc = new MetadataService(new MetadataCache(file), async () => api);
    const status = await svc.picklist('Lead', 'Status');
    expect(status?.values.map((v) => v.value)).toEqual([
      'Open - Not Contacted',
      'Working - Contacted',
    ]);
    expect((await svc.layout('Lead', 'Create')).sections[0]?.heading).toBe('Lead Information');
    const calls = api.get.mock.calls.length;
    svc.cache.close();

    const api2 = fakeApi({});
    const again = new MetadataService(new MetadataCache(file), async () => api2);
    expect((await again.field('Lead', 'status'))?.label).toBe('Lead Status');
    expect((await again.picklist('Lead', 'Status'))?.defaultValue).toBe('Open - Not Contacted');
    expect((await again.layout('Lead', 'Create')).sections).toHaveLength(1);
    expect(api2.get).not.toHaveBeenCalled();
    expect(calls).toBe(3);
    again.cache.close();
  });

  it('M12a-5: compact layout, record quick actions and related lists, cached', async () => {
    const api = fakeApi({
      '/ui-api/layout/Lead?layoutType=Compact&mode=View': {
        id: '0AH',
        sections: [
          {
            // The UI API sends compact layout sections without an id or heading.
            id: null,
            heading: null,
            useHeading: false,
            columns: 1,
            layoutRows: [
              {
                layoutItems: [
                  {
                    label: 'Name',
                    layoutComponents: [{ apiName: 'Name', componentType: 'Field' }],
                  },
                ],
              },
              {
                layoutItems: [
                  {
                    label: 'Company',
                    layoutComponents: [{ apiName: 'Company', componentType: 'Field' }],
                  },
                ],
              },
            ],
          },
        ],
      },
      '/ui-api/related-list-info/Lead': {
        relatedLists: [
          {
            relatedListId: 'CampaignMembers',
            label: 'Campaign History',
            entityApiName: 'CampaignMember',
          },
          { relatedListId: null, label: 'broken' },
        ],
      },
      '/ui-api/actions/object/Lead/record-create': { actions: {} },
      '/sobjects/Lead/describe/layouts/': {
        buttonLayoutSection: { detailButtons: [{ name: 'Submit', label: 'Submit for Approval' }] },
        quickActionList: {
          quickActionListItems: [
            { quickActionName: 'Global.NewCase', label: 'New Case', type: 'Create' },
            { quickActionName: 'Submit', label: 'dup' },
          ],
        },
      },
      ...routes, // after the specific routes: the fake matches by prefix, in order
    });
    const svc = new MetadataService(new MetadataCache(':memory:'), async () => api);
    const compact = await svc.compactLayout('Lead');
    expect(compact.mode).toBe('View');
    expect(compact.sections[0]?.rows.map((r) => r[0]?.fields[0])).toEqual(['Name', 'Company']);
    // The Full View layout and the compact layout are cached apart.
    expect(svc.cache.layout('Lead', 'View', RT)).toBeNull();
    expect(await svc.relatedLists('Lead')).toEqual([
      { relationship: 'CampaignMembers', label: 'Campaign History', object: 'CampaignMember' },
    ]);
    const actions = await svc.actions('Lead');
    expect(actions.map((a) => [a.apiName, a.source])).toEqual([
      ['Submit', 'layoutButton'],
      ['Global.NewCase', 'quickAction'],
    ]);
    const calls = api.get.mock.calls.length;
    await svc.compactLayout('Lead');
    await svc.relatedLists('Lead');
    expect(api.get.mock.calls.length).toBe(calls);
  });

  it('de-duplicates concurrent loads and searches cached fields', async () => {
    const api = fakeApi(routes);
    const svc = new MetadataService(new MetadataCache(':memory:'), async () => api);
    await Promise.all([svc.getObject('Lead'), svc.getObject('Lead'), svc.listObjects()]);
    expect(api.get.mock.calls.filter(([p]) => p === '/ui-api/object-info/Lead')).toHaveLength(1);
    const hits = svc.search('status');
    expect(hits).toContainEqual({
      kind: 'field',
      object: 'Lead',
      field: 'Status',
      label: 'Lead Status',
      dataType: 'Picklist',
    });
    expect(svc.search('lea').some((h) => h.kind === 'object')).toBe(true);
  });

  it('B03: a search that starts with an object name loads that object first', async () => {
    const api = fakeApi(routes);
    const svc = new MetadataService(new MetadataCache(':memory:'), async () => api);
    expect(svc.search('status')).toEqual([]); // nothing opened yet
    const byLabel = await svc.searchFields('Lead Status');
    expect(byLabel).toContainEqual(expect.objectContaining({ object: 'Lead', field: 'Status' }));
    expect(byLabel.every((h) => h.kind === 'field')).toBe(true);
    const byDot = await svc.searchFields('lead.status');
    expect(byDot.map((h) => h.kind === 'field' && h.field)).toEqual(['Status']);
    // The object alone lists all its fields; an unknown prefix falls back to the cache search.
    expect((await svc.searchFields('Lead')).length).toBeGreaterThan(1);
    expect(await svc.searchFields('Nope Status')).toEqual(svc.search('Nope Status'));
  });

  it('warm-up reports progress and collects per-object errors', async () => {
    const svc = new MetadataService(new MetadataCache(':memory:'), async () => fakeApi(routes));
    const seen: number[] = [];
    const r = await svc.warmUp(['Lead', 'Nope__c', 'Lead'], {
      onProgress: (p) => seen.push(p.done),
    });
    expect(r.total).toBe(2);
    expect(r.done).toBe(2);
    expect(r.errors.map((e) => e.object)).toEqual(['Nope__c']);
    expect(seen.at(-1)).toBe(2);
  });

  it('reload("changed") drops objects reported by Tooling or with a new eTag', async () => {
    const cache = new MetadataCache(':memory:');
    let info = leadInfo('e1');
    const api = fakeApi(routes);
    api.get.mockImplementation(async (path: string) =>
      path === '/ui-api/object-info/Lead' ? info : fakeApi(routes).get(path),
    );
    let connects = 0;
    const svc = new MetadataService(cache, async () => {
      connects++;
      return api;
    });
    await svc.picklists('Lead');
    cache.setMeta('lastSync', '2026-01-01T00:00:00.000Z');

    let r = await svc.reload('changed');
    expect(r.invalidated).toEqual([]);
    expect(cache.picklists('Lead', RT)).not.toBeNull();

    info = leadInfo('e2');
    r = await svc.reload('changed');
    expect(r.invalidated).toEqual(['Lead']);
    expect(cache.picklists('Lead', RT)).toBeNull(); // dependents dropped
    expect(cache.objectETag('Lead')).toBe('e2');

    vi.mocked(api.toolingQuery).mockImplementation(async (soql: string) =>
      soql.startsWith('SELECT TableEnumOrId FROM CustomField')
        ? ([{ TableEnumOrId: 'Lead' }] as never)
        : [],
    );
    r = await svc.reload('changed');
    expect(r.invalidated).toEqual(['Lead']);
    expect(cache.object('Lead')).toBeNull();
    expect(connects).toBe(4);

    await svc.reload('reconnect');
    expect(connects).toBe(5);
    await svc.reload('all');
    expect(cache.getMeta('lastSync')).not.toBeNull();
  });

  it('Sync Metadata fetches the app list again, so New Test reads it from the cache', async () => {
    const cache = new MetadataCache(':memory:');
    let label = 'Sales';
    const api = fakeApi(routes);
    api.get.mockImplementation(async (path: string) =>
      path.startsWith('/ui-api/apps')
        ? { apps: [{ appId: '02u1', developerName: 'LightningSales', label, navType: 'Standard' }] }
        : fakeApi(routes).get(path),
    );
    const svc = new MetadataService(cache, async () => api);
    expect((await svc.components('app')).map((a) => a.label)).toEqual(['Sales']);

    for (const mode of ['changed', 'all'] as const) {
      label = `Sales ${mode}`;
      await svc.reload(mode);
      expect(cache.components('app')?.map((a) => a.label)).toEqual([label]);
    }
    // An app list that cannot be read does not fail the sync; the next read fetches it.
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/ui-api/apps')) throw new Error('boom');
      return fakeApi(routes).get(path);
    });
    await expect(svc.reload('changed')).resolves.toMatchObject({ mode: 'changed' });
    expect(cache.components('app')).toBeNull();
  });

  it('a request that never answers fails after the time limit; the next read retries', async () => {
    let calls = 0;
    const conn = {
      request: () => {
        calls++;
        return calls === 1
          ? new Promise(() => undefined) // a dropped connection: never settles
          : Promise.resolve({
              apps: [{ appId: '02u1', developerName: 'LightningSales', label: 'Sales' }],
            });
      },
    };
    const api = sfApiFromConnection(conn as never, '62.0', 50);
    const svc = new MetadataService(new MetadataCache(':memory:'), async () => api);
    await expect(svc.components('app')).rejects.toThrow(
      /GET \/services\/data\/v62.0\/ui-api\/apps.* timed out/,
    );
    expect((await svc.components('app')).map((a) => a.label)).toEqual(['Sales']);
  });
});

describe('objectsUsedBy', () => {
  it('collects page and target objects from nested steps', () => {
    const t = {
      steps: [
        {
          id: 's_1',
          type: 'ui.pageContext',
          connection: 'Dev',
          page: { kind: 'sfRecord', object: 'Lead', recordType: null },
          steps: [
            {
              id: 's_2',
              type: 'group',
              name: 'g',
              steps: [
                {
                  id: 's_3',
                  type: 'ui.action',
                  target: { kind: 'sfField', object: 'Account', field: 'Name', section: null },
                  interaction: 'set',
                },
              ],
            },
          ],
        },
      ],
    } as unknown as TestCase;
    expect(objectsUsedBy([t])).toEqual(['Account', 'Lead']);
  });
});

describe('Metadata Cache language', () => {
  it('refetches labels when the user language changes (labels are in the user language)', () => {
    const cache = new MetadataCache(':memory:');
    expect(syncLanguage(cache, 'en_US')).toBe(false);
    cache.setMeta('lastSync', '2026-12-10T00:00:00Z');
    expect(syncLanguage(cache, 'en_US')).toBe(false);
    expect(cache.getMeta('lastSync')).not.toBeNull();
    expect(syncLanguage(cache, 'de')).toBe(true);
    expect(cache.getMeta('lastSync')).toBeNull();
    expect(cache.getMeta('language')).toBe('de');
    expect(syncLanguage(cache, null)).toBe(false);
    cache.close();
  });
});
