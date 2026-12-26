import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DetectorRegistry } from '../../src/detectors/registry.js';
import { BrokenAssetsDetector } from '../../src/detectors/broken-assets.js';
import { JavaScriptErrorsDetector } from '../../src/detectors/js-errors.js';
import { NetworkErrorsDetector } from '../../src/detectors/network-errors.js';
import { Scanner } from '../../src/scanner/index.js';

/**
 * The scanner aborts images, fonts and styles to save time. Those aborts used to come
 * back as failed requests, failed assets and console errors on a healthy site.
 */
describe('requests the scanner blocks itself', () => {
  let server: Server;
  let url: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/') {
        res.setHeader('content-type', 'text/html');
        res.end('<!doctype html><title>t</title><img src="/ok.png" alt=""><script src="/drop.js"></script>');
      } else if (req.url === '/drop.js') {
        req.socket.destroy();
      } else {
        res.end('ok');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('are not reported, while a real failure on the same page still is', async () => {
    const registry = new DetectorRegistry();
    registry.register(new NetworkErrorsDetector());
    registry.register(new BrokenAssetsDetector());
    registry.register(new JavaScriptErrorsDetector());

    const results = await new Scanner(registry).scan({
      url,
      headless: true,
      crawler: { maxDepth: 0, maxPages: 1, rateLimitMs: 0 },
      progressFormat: 'minimal',
    });
    const messages = results.pages
      .flatMap((page) => page.detectorResults.flatMap((result) => result.issues))
      .map((issue) => `${issue.type} ${issue.message}`);

    expect(messages.filter((m) => m.includes('ok.png') || m.includes('BLOCKED_BY_CLIENT'))).toEqual([]);
    expect(messages.some((m) => m.startsWith('request-failed') && m.includes('drop.js'))).toBe(true);
    expect(messages.some((m) => m.startsWith('failed-script') && m.includes('drop.js'))).toBe(true);
  }, 60_000);
});
