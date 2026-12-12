import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { runSteps } from '../test-util';

describe('Read File', () => {
  it('reads a project file', async () => {
    const r = await runSteps(
      [{ id: 's_r', type: 'readFile', source: 'data/notes.txt', options: { saveTo: 'text' } }],
      {},
      { files: { 'data/notes.txt': '\uFEFFhello' } },
    );
    expect(r.variables['text']).toBe('hello');
  });
  it('reads a URL and fails on HTTP errors', async () => {
    const server = createServer((req, res) => {
      res.statusCode = req.url === '/ok' ? 200 : 404;
      res.end(req.url === '/ok' ? 'from url' : 'nope');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const r = await runSteps([
        { id: 's_r', type: 'readFile', source: `${base}/ok` },
        { id: 's_x', type: 'readFile', source: `${base}/missing` },
      ]);
      expect(r.steps[0]?.output).toBe('from url');
      expect(r.steps[1]?.error?.message).toMatch(/HTTP 404/);
    } finally {
      server.close();
    }
  });
});
