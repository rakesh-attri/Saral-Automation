import { describe, expect, it } from 'vitest';
import { logMessage, recentMessages, reportBody, scrub } from './messageLog';

const info = {
  name: 'S',
  version: '1.4.0',
  platform: 'win32',
  versions: { electron: '40', chrome: '140', node: '24' },
};

describe('Report a problem body', () => {
  it('keeps the last 20 messages', () => {
    for (let i = 0; i < 25; i++) logMessage(`m${i}`, i % 2 === 0);
    const m = recentMessages();
    expect(m).toHaveLength(20);
    expect(m[0]?.text).toBe('m5');
  });

  it('masks paths, user names and tokens', () => {
    expect(scrub('Cannot read C:\\Users\\rakesh\\proj\\tests\\a.yaml now')).toBe(
      'Cannot read <path> now',
    );
    expect(scrub('open /home/me/p/x.yaml')).toBe('open <path>');
    expect(scrub('login as me@x.example.com failed')).toBe('login as <user> failed');
    expect(scrub('token 00D5g000001abcd!AQ8AQ.xyz')).toBe('token ***');
    expect(scrub('Lead · Last Name set to Smith')).toBe('Lead · Last Name set to Smith');
  });

  it('has the app version, project name and messages', () => {
    const body = reportBody(info, 'Sales QA', [
      { at: '10:00:00', error: true, text: 'Save failed in /tmp/a/b.yaml' },
    ]);
    expect(body).toContain('Version 1.4.0 · win32 · Electron 40 · Chrome 140');
    expect(body).toContain('Project: Sales QA');
    expect(body).toContain('10:00:00 ✗ Save failed in <path>');
  });
});
