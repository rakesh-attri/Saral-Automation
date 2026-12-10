import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { MemorySecretStore, cachePath, openMetadataService } from '@saral/metadata';
import { connectionFromEnv } from './env';

/** M3: load Lead metadata from the Dev org into the SQLite cache and read it back. */
const conn = connectionFromEnv();

test('loads Lead: Status picklist values and the New (Create) layout sections', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;

  const root = await mkdtemp(join(tmpdir(), 'saral-m3-'));
  try {
    const { service, org } = await openMetadataService(conn, new MemorySecretStore(), {
      projectRoot: root,
    });
    const objects = await service.listObjects();
    expect(objects.some((o) => o.apiName === 'Lead')).toBe(true);

    const lead = await service.getObject('Lead');
    expect(lead.fields.find((f) => f.apiName === 'Status')?.dataType).toBe('Picklist');

    const status = await service.picklist('Lead', 'Status');
    const values = status?.values.map((v) => v.value) ?? [];
    console.log(`Lead.Status values: ${values.join(', ')}`);
    expect(values).toEqual(
      expect.arrayContaining([
        'Open - Not Contacted',
        'Working - Contacted',
        'Closed - Converted',
        'Closed - Not Converted',
      ]),
    );

    const layout = await service.layout('Lead', 'Create');
    const headings = layout.sections.map((s) => s.heading);
    console.log(`Lead Create layout sections: ${headings.join(' | ')}`);
    expect(headings).toContain('Lead Information');
    const fields = layout.sections.flatMap((s) => s.rows.flat().flatMap((i) => i.fields));
    expect(fields).toEqual(expect.arrayContaining(['LastName', 'Company', 'Status']));

    expect((await stat(cachePath(root, org.orgId))).isFile()).toBe(true);
    service.cache.close();

    // Second open: served from the cache file.
    const { service: again } = await openMetadataService(conn, new MemorySecretStore(), {
      projectRoot: root,
    });
    expect(again.cache.picklists('Lead', lead.defaultRecordTypeId ?? '')).not.toBeNull();
    expect(again.cache.layout('Lead', 'Create', layout.recordTypeId)).not.toBeNull();

    // Metadata Explorer data sources and "Refresh changed" run against the real APIs.
    expect((await again.actions('Lead')).length).toBeGreaterThan(0);
    for (const kind of ['app', 'flexipage', 'lwc', 'aura', 'vf'] as const)
      expect(Array.isArray(await again.components(kind))).toBe(true);
    expect((await again.components('app')).length).toBeGreaterThan(0);
    const r = await again.reload('changed');
    expect(r.mode).toBe('changed');
    again.cache.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
