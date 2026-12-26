import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrokenLinksDetector, DetectorRegistry } from '../../src/detectors/index';
import { Scanner } from '../../src/scanner';

const HOME = `<!doctype html><title>Home</title>
<svg width="100" height="40"><a href="/from-svg"><text y="20">Map</text></a></svg>
<svg width="100" height="40"><a href="/missing"><text y="20">Gone</text></a></svg>
<a href="/from-html">Page</a>`;

describe('links inside SVG', () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const found = req.url !== '/missing';
      res.writeHead(found ? 200 : 404, { 'content-type': 'text/html' });
      res.end(req.url === '/' ? HOME : '<!doctype html><title>Page</title>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('crawls them and checks them for broken links', async () => {
    const registry = new DetectorRegistry();
    registry.register(new BrokenLinksDetector());

    const results = await new Scanner(registry).scan({
      url: `${base}/`,
      screenshots: false,
      crawler: { maxDepth: 1, maxPages: 5, rateLimitMs: 0 },
    });

    const visited = results.pages.map((page) => page.url);
    expect(visited).toContain(`${base}/from-html`);
    expect(visited).toContain(`${base}/from-svg`);

    const messages = results.pages.flatMap((page) =>
      page.detectorResults.flatMap((result) => result.issues.map((issue) => issue.message)),
    );
    expect(messages.some((message) => message.includes(`${base}/missing (HTTP 404)`))).toBe(true);
  }, 30000);
});
