import { createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { request, type Page } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import { BrokenLinksDetector } from '../../src/detectors/broken-links.js';

function makePage(url: string, hrefs: string[]) {
  const head = vi.fn().mockResolvedValue({ status: () => 200, statusText: () => 'OK' });
  const page = {
    url: () => url,
    $$eval: vi.fn().mockResolvedValue(hrefs.map((href) => ({ href, text: 'Link', rel: '' }))),
    request: { head }
  };
  return { page: page as unknown as Page, head };
}

describe('BrokenLinksDetector section links', () => {
  it('does not request the page again for a link to one of its own sections', async () => {
    const { page, head } = makePage('https://example.com/terms?a=1', [
      'https://example.com/terms?a=1#main-content',
      'https://example.com/terms?a=1#billing'
    ]);
    head.mockRejectedValue(new Error('Timeout 5000ms exceeded.'));

    expect(await new BrokenLinksDetector().scan(page)).toHaveLength(0);
    expect(head).not.toHaveBeenCalled();
  });

  it('requests another page once, whatever section the links point to', async () => {
    const { page, head } = makePage('https://example.com/', [
      'https://example.com/docs#one',
      'https://example.com/docs#two',
      'https://example.com/docs'
    ]);

    await new BrokenLinksDetector().scan(page);

    expect(head).toHaveBeenCalledTimes(1);
  });

  it('still reports a broken page that is linked by section', async () => {
    const { page, head } = makePage('https://example.com/', ['https://example.com/gone#part']);
    head.mockResolvedValue({ status: () => 404, statusText: () => 'Not Found' });

    const issues = await new BrokenLinksDetector().scan(page);

    expect(issues.map((issue) => issue.type)).toEqual(['broken-link-404']);
  });
});

describe('BrokenLinksDetector connections', () => {
  it('does not report working links when the server stops answering on a kept-open connection', async () => {
    const used = new Set<Socket>();
    const server = createServer((req, res) => {
      if (used.has(req.socket)) return;
      used.add(req.socket);
      res.setHeader('content-length', '5');
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const context = await request.newContext();
    const { page } = makePage(`${base}/`, [`${base}/one`, `${base}/two`]);

    try {
      const issues = await new BrokenLinksDetector().scan(Object.assign(page, { request: context }));
      expect(issues).toHaveLength(0);
    } finally {
      await context.dispose();
      server.closeAllConnections();
      server.close();
    }
  }, 15_000);
});
