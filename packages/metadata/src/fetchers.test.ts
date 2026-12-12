import { describe, expect, it } from 'vitest';
import {
  decodeEntities,
  normalizeLayout,
  normalizeObjectInfo,
  normalizePicklists,
} from './fetchers';

describe('UI API labels are HTML-escaped', () => {
  it('decodes entities', () => {
    expect(decodeEntities('D&amp;B Company ID')).toBe('D&B Company ID');
    expect(decodeEntities('&lt;a&gt; &quot;x&quot; &#39;y&#39; &#228;')).toBe('<a> "x" \'y\' ä');
    expect(decodeEntities('plain')).toBe('plain');
  });

  it('field, object, picklist and layout labels come out plain', () => {
    const o = normalizeObjectInfo({
      apiName: 'Lead',
      label: 'Lead &amp; Co',
      labelPlural: 'Leads &amp; Co',
      fields: {
        DandbCompanyId: {
          apiName: 'DandbCompanyId',
          label: 'D&amp;B Company ID',
          dataType: 'Reference',
          inlineHelpText: 'a &lt; b',
        },
      },
    } as never);
    expect(o.label).toBe('Lead & Co');
    expect(o.labelPlural).toBe('Leads & Co');
    expect(o.fields[0]?.label).toBe('D&B Company ID');
    expect(o.fields[0]?.inlineHelpText).toBe('a < b');
    const [p] = normalizePicklists(
      {
        picklistFieldValues: { Status: { values: [{ value: 'R&D', label: 'R&amp;D' }] } },
      } as never,
      '012',
    );
    expect(p?.values[0]?.label).toBe('R&D');
    const l = normalizeLayout(
      {
        sections: [
          {
            id: 's',
            heading: 'Q&amp;A',
            columns: 1,
            layoutRows: [{ layoutItems: [{ label: 'D&amp;B', layoutComponents: [] }] }],
          },
        ],
      } as never,
      'Lead',
      'Create',
      '012',
    );
    expect(l.sections[0]?.heading).toBe('Q&A');
    expect(l.sections[0]?.rows[0]?.[0]?.label).toBe('D&B');
  });
});
