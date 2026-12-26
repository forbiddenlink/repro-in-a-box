import type { Page } from '@playwright/test';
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
