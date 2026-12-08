import { describe, expect, it } from 'vitest';
import { errorText, idList, plainRecords } from '../sf-api';

describe('Salesforce API helpers', () => {
  it('strips jsforce attributes, also from relationships', () => {
    const rows = [
      {
        attributes: { type: 'Lead' },
        Id: '1',
        Owner: { attributes: { type: 'User' }, Name: 'Ada' },
      },
      {
        attributes: { type: 'Lead' },
        Id: '2',
        Tasks: { totalSize: 1, done: true, records: [{ attributes: {}, Id: 't' }] },
      },
    ];
    expect(plainRecords(rows)).toEqual([
      { Id: '1', Owner: { Name: 'Ada' } },
      { Id: '2', Tasks: [{ Id: 't' }] },
    ]);
  });
  it('accepts ids as text, lists or records', () => {
    expect(idList('a; b,c d')).toEqual(['a', 'b', 'c', 'd']);
    expect(idList(['a', { Id: 'b' }])).toEqual(['a', 'b']);
    expect(idList('')).toEqual([]);
  });
  it('formats save errors', () => {
    expect(
      errorText({
        success: false,
        errors: [{ statusCode: 'REQUIRED_FIELD_MISSING', message: 'LastName' }, 'x'],
      }),
    ).toBe('REQUIRED_FIELD_MISSING LastName; x');
  });
});
