import { describe, expect, it } from 'vitest';
import { plainMessage } from './plainMessage';

describe('plainMessage (M12a-3)', () => {
  it('drops inline and multi-line stack frames', () => {
    expect(
      plainMessage(
        `Failed: locator.count: SyntaxError: Bad XPath. at Object.queryAll (<anonymous>:6532:25) at InjectedScript._queryEngineAll (<anonymous>:7292:49)`,
      ),
    ).toBe('Failed: locator.count: SyntaxError: Bad XPath.');
    expect(plainMessage('Error: no\n    at a (x.js:1:2)\n    at b (y.js:3:4)')).toBe('Error: no');
  });
  it('caps long text', () => {
    const t = plainMessage('x'.repeat(500), 20);
    expect(t).toHaveLength(20);
    expect(t.endsWith('…')).toBe(true);
  });
});
