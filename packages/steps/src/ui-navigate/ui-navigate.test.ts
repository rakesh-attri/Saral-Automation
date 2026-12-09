import { describe, expect, it } from 'vitest';
import { QUALIFIED_APP, navigatePath } from './execute';
import { describe as describeStep } from './schema';
import { UiNavigateStepSchema } from '@saral/model';

describe('navigatePath', () => {
  it('builds Lightning paths for each target kind', () => {
    expect(navigatePath({ kind: 'app', app: 'standard__LightningSales' })).toBe(
      '/lightning/app/standard__LightningSales',
    );
    expect(navigatePath({ kind: 'objectHome', object: 'Lead' })).toBe('/lightning/o/Lead/home');
    expect(navigatePath({ kind: 'new', object: 'Lead', recordType: null })).toBe(
      '/lightning/o/Lead/new',
    );
    expect(
      navigatePath(
        { kind: 'new', object: 'Lead', recordType: 'Partner' },
        { recordTypeId: '012000000000001' },
      ),
    ).toBe('/lightning/o/Lead/new?recordTypeId=012000000000001');
    expect(
      navigatePath(
        { kind: 'record', object: 'Lead', recordId: '{id}', mode: 'edit' },
        { recordId: '00Q000000000001AAA' },
      ),
    ).toBe('/lightning/r/Lead/00Q000000000001AAA/edit');
    expect(navigatePath({ kind: 'url', url: '/apex/Foo' })).toBe('/apex/Foo');
    expect(navigatePath({ kind: 'list', object: 'Lead', filter: 'Recent' })).toBe(
      '/lightning/o/Lead/list?filterName=Recent',
    );
    expect(navigatePath({ kind: 'list', object: 'Lead' })).toBe('/lightning/o/Lead/list');
    expect(navigatePath({ kind: 'app', app: 'Sales' }, { appId: '06m000000000001' })).toBe(
      '/lightning/app/06m000000000001',
    );
  });
  it('tells qualified app names from plain ones', () => {
    expect(QUALIFIED_APP.test('standard__Sales')).toBe(true);
    expect(QUALIFIED_APP.test('06m5g000001ABCDAA1')).toBe(true);
    expect(QUALIFIED_APP.test('Sales')).toBe(false);
  });
  it('rejects values that are not record ids', () => {
    expect(() =>
      navigatePath({ kind: 'record', object: 'Lead', recordId: 'x', mode: 'view' }),
    ).toThrow(/not a Salesforce record id/);
  });
  it('validates and describes the step', () => {
    const s = UiNavigateStepSchema.parse({
      id: 's_1',
      type: 'ui.navigate',
      connection: 'A',
      to: { kind: 'new', object: 'Lead' },
    });
    expect(describeStep(s)).toBe('Navigate to new Lead');
    expect(s.waits).toMatchObject({ before: 'none', after: 'none', timeoutMs: 30000 });
  });
});
