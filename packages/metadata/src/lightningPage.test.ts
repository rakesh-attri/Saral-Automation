import { describe, expect, it } from 'vitest';
import type { SfApi } from './api';
import {
  fetchLightningPage,
  fetchPageAssignments,
  normalizeAssignments,
  normalizeLightningPage,
  pageLabel,
  type RawFlexiPage,
} from './lightningPage';

const field = (name: string, behavior = 'none', visibilityRule: unknown = null) => ({
  componentInstance: null,
  fieldInstance: {
    fieldItem: `Record.${name}`,
    fieldInstanceProperties: [{ name: 'uiBehavior', value: behavior }],
    visibilityRule,
  },
});
const comp = (
  componentName: string,
  props: Record<string, string>,
  visibilityRule: unknown = null,
) => ({
  componentInstance: {
    componentName,
    componentInstanceProperties: Object.entries(props).map(([name, value]) => ({ name, value })),
    visibilityRule,
  },
  fieldInstance: null,
});

// Same shape as the Tooling `FlexiPage.Metadata` of the Dev org's Lead_Dynamic_Forms page.
const PAGE: RawFlexiPage = {
  sobjectType: 'Lead',
  flexiPageRegions: [
    {
      name: 'Facet-c1',
      type: 'Facet',
      itemInstances: [field('Name', 'required'), field('Status', 'required')],
    },
    {
      name: 'Facet-c2',
      type: 'Facet',
      itemInstances: [field('Phone'), field('Rating', 'readonly')],
    },
    {
      name: 'Facet-cols',
      type: 'Facet',
      itemInstances: [
        comp('flexipage:column', { body: 'Facet-c1' }),
        comp('flexipage:column', { body: 'Facet-c2' }),
      ],
    },
    {
      name: 'Facet-c3',
      type: 'Facet',
      itemInstances: [field('Industry', 'none', { criteria: [] })],
    },
    {
      name: 'Facet-cols2',
      type: 'Facet',
      itemInstances: [comp('flexipage:column', { body: 'Facet-c3' })],
    },
    {
      name: 'Facet-details',
      type: 'Facet',
      itemInstances: [
        comp('flexipage:fieldSection', { label: 'Lead Details', columns: 'Facet-cols' }),
        comp(
          'flexipage:fieldSection',
          { label: '@@@SFDCMore_DetailsSFDC@@@', columns: 'Facet-cols2' },
          { criteria: [] },
        ),
      ],
    },
    {
      name: 'header',
      type: 'Region',
      itemInstances: [comp('force:highlightsPanel', { collapsed: 'false' })],
    },
    {
      name: 'main',
      type: 'Region',
      itemInstances: [comp('flexipage:tab', { body: 'Facet-details', title: 'Details' })],
    },
  ],
};

describe('Lightning record pages', () => {
  it('reads field sections in page order, column by column, through tabs', () => {
    const p = normalizeLightningPage('Lead_Dynamic_Forms', PAGE, '2026-12-01T00:00:00.000Z');
    expect(p.object).toBe('Lead');
    expect(p.sections.map((s) => s.heading)).toEqual(['Lead Details', 'More Details']);
    expect(p.sections[0]?.fields).toEqual([
      { field: 'Name', behavior: 'required', conditional: false },
      { field: 'Status', behavior: 'required', conditional: false },
      { field: 'Phone', behavior: 'none', conditional: false },
      { field: 'Rating', behavior: 'readonly', conditional: false },
    ]);
    expect(p.sections[1]).toEqual({
      heading: 'More Details',
      conditional: true,
      fields: [{ field: 'Industry', behavior: 'none', conditional: true }],
    });
  });

  it('turns standard label references into text', () => {
    expect(pageLabel('@@@SFDCLead_InformationSFDC@@@')).toBe('Lead Information');
    expect(pageLabel('Plain')).toBe('Plain');
  });

  it('lists View page assignments, profile-specific first', () => {
    const list = normalizeAssignments({
      actionOverrides: [
        {
          actionName: 'View',
          type: 'Flexipage',
          content: 'Lead_A',
          pageOrSobjectType: 'Lead',
          formFactor: 'Large',
        },
        { actionName: 'Edit', type: 'Flexipage', content: 'X', pageOrSobjectType: 'Lead' },
      ],
      profileActionOverrides: [
        {
          actionName: 'View',
          type: 'Flexipage',
          content: 'Lead_B',
          pageOrSobjectType: 'Lead',
          profile: 'Admin',
          recordType: 'Lead.Partner',
        },
      ],
    });
    expect(list.map((a) => a.page)).toEqual(['Lead_B', 'Lead_A']);
    expect(list[0]).toMatchObject({ profile: 'Admin', recordType: 'Lead.Partner' });
  });

  it('fetches a page by name (Metadata one row at a time) and refuses odd names', async () => {
    const queries: string[] = [];
    const api = {
      toolingQuery: async (q: string) => {
        queries.push(q);
        return q.includes('Metadata')
          ? [{ Metadata: PAGE }]
          : [{ Id: '0M0x', LastModifiedDate: 'd' }];
      },
    } as unknown as SfApi;
    const p = await fetchLightningPage(api, 'ns__Lead_Page');
    expect(p.name).toBe('ns__Lead_Page');
    expect(queries[0]).toContain("DeveloperName = 'Lead_Page' AND NamespacePrefix = 'ns'");
    expect(queries[1]).toContain("WHERE Id = '0M0x'");
    await expect(fetchLightningPage(api, "x' OR Id != '")).rejects.toThrow(/Invalid/);
  });

  it('finds a standard app under the standard namespace', async () => {
    const api = {
      toolingQuery: async (q: string) =>
        q.includes('Metadata')
          ? [
              {
                Metadata: {
                  actionOverrides: [
                    {
                      actionName: 'View',
                      type: 'Flexipage',
                      content: 'Lead_Dynamic_Forms',
                      pageOrSobjectType: 'Lead',
                    },
                  ],
                },
              },
            ]
          : [{ Id: '02u1', NamespacePrefix: 'standard' }],
    } as unknown as SfApi;
    expect((await fetchPageAssignments(api, 'LightningSales'))[0]?.page).toBe('Lead_Dynamic_Forms');
  });
});
