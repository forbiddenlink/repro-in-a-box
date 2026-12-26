import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chromium } from '@playwright/test';
import { Scanner } from '../src/scanner/index.js';
import { DetectorRegistry } from '../src/detectors/registry.js';
import { IssueCategory, type Detector } from '../src/detectors/base.js';

const ROOT = 'https://example.invalid/';
const GONE = 'browserContext.close: Target page, context or browser has been closed';

const browser = vi.hoisted(() => {
  const makePage = () => ({
    goto: vi.fn(),
    evaluate: vi.fn().mockResolvedValue(undefined),
    waitForTimeout: vi.fn().mockResolvedValue(undefined),
    $$eval: vi.fn().mockResolvedValue([]),
    setDefaultTimeout: vi.fn(),
    setDefaultNavigationTimeout: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  });
  const context = {
    newPage: vi.fn(),
    clearCookies: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
  return {
    makePage,
    pages: [] as ReturnType<typeof makePage>[],
    context,
    newContext: vi.fn().mockResolvedValue(context),
    isConnected: vi.fn().mockReturnValue(true),
    close: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('@playwright/test', () => ({
  chromium: { launch: vi.fn().mockResolvedValue(browser) },
}));

function createDetector(id = 'test'): Detector {
  return {
    id,
    name: 'Test detector',
    description: 'Synthetic detector',
    category: IssueCategory.CUSTOM,
    attach: vi.fn().mockResolvedValue(undefined),
    scan: vi.fn().mockResolvedValue([]),
    collect: vi.fn().mockResolvedValue({
      detector: 'test', url: ROOT, startTime: 0, endTime: 0, duration: 0, issues: [],
    }),
    cleanup: vi.fn().mockResolvedValue(undefined),
  };
}

function runScan(extra: Record<string, unknown> = {}) {
  const registry = new DetectorRegistry();
  registry.register(createDetector());
  return new Scanner(registry).scan({
    url: ROOT,
    crawler: { maxDepth: 1, maxPages: 5, rateLimitMs: 0 },
    assetBlocking: { enabled: false },
    progressFormat: 'minimal',
    ...extra,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  browser.pages = [];
  browser.context.newPage.mockImplementation(() => {
    const page = browser.makePage();
    page.goto.mockResolvedValue({ status: () => 200 });
    browser.pages.push(page);
    return Promise.resolve(page);
  });
  browser.context.close.mockResolvedValue(undefined);
  browser.close.mockResolvedValue(undefined);
});

describe('page crash recovery', () => {
  it('records a page that crashes twice as a finding and continues on a fresh page', async () => {
    browser.context.newPage.mockImplementationOnce(() => {
      const page = browser.makePage();
      page.$$eval.mockResolvedValue([{ href: `${ROOT}a` }, { href: `${ROOT}b` }]);
      page.goto
        .mockResolvedValueOnce({ status: () => 200 })
        .mockRejectedValueOnce(new Error('page.goto: Page crashed'));
      browser.pages.push(page);
      return Promise.resolve(page);
    });

    browser.context.newPage.mockImplementationOnce(() => {
      const page = browser.makePage();
      page.goto.mockRejectedValueOnce(new Error('page.goto: Page crashed'));
      browser.pages.push(page);
      return Promise.resolve(page);
    });

    const results = await runScan();

    const urls = results.pages.map((p) => p.url);
    expect(urls).toEqual([ROOT, `${ROOT}a`, `${ROOT}b`]);
    const crashed = results.pages[1].detectorResults.flatMap((r) => r.issues);
    expect(crashed).toHaveLength(1);
    expect(crashed[0]).toMatchObject({ type: 'page-crash', severity: 'error', url: `${ROOT}a` });
    expect(results.summary.totalIssues).toBe(1);
    // The crashed page was replaced, and the next URL loaded on the replacement.
    expect(browser.pages.length).toBeGreaterThanOrEqual(2);
    expect(browser.pages[browser.pages.length - 1].goto).toHaveBeenCalledWith(`${ROOT}b`, expect.anything());
  });

  it('scans a page that only crashed because of earlier pages, using a clean browser', async () => {
    browser.context.newPage.mockImplementationOnce(() => {
      const page = browser.makePage();
      page.$$eval.mockResolvedValue([{ href: `${ROOT}a` }, { href: `${ROOT}b` }]);
      page.goto
        .mockResolvedValueOnce({ status: () => 200 })
        .mockRejectedValueOnce(new Error('page.goto: Page crashed'));
      browser.pages.push(page);
      return Promise.resolve(page);
    });

    const results = await runScan();

    expect(results.pages.map((p) => p.url)).toEqual([ROOT, `${ROOT}a`, `${ROOT}b`]);
    expect(results.summary.totalIssues).toBe(0);
    expect(chromium.launch).toHaveBeenCalledTimes(2);
    // The clean browser is closed after that page, so both launches are closed by the end.
    expect(browser.close).toHaveBeenCalledTimes(2);
  });

  it('records a navigation timeout as a finding and continues', async () => {
    browser.context.newPage.mockImplementationOnce(() => {
      const page = browser.makePage();
      page.$$eval.mockResolvedValue([{ href: `${ROOT}slow` }, { href: `${ROOT}b` }]);
      page.goto
        .mockResolvedValueOnce({ status: () => 200 })
        .mockRejectedValueOnce(new Error('page.goto: Timeout 30000ms exceeded.'));
      browser.pages.push(page);
      return Promise.resolve(page);
    });

    const results = await runScan();

    expect(results.pages.map((p) => p.url)).toEqual([ROOT, `${ROOT}slow`, `${ROOT}b`]);
    const issues = results.pages[1].detectorResults.flatMap((r) => r.issues);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ type: 'page-timeout', severity: 'error' });
  });

  it('still rejects non-crash navigation failures', async () => {
    browser.context.newPage.mockImplementationOnce(() => {
      const page = browser.makePage();
      page.goto.mockRejectedValueOnce(new Error('net::ERR_NAME_NOT_RESOLVED'));
      browser.pages.push(page);
      return Promise.resolve(page);
    });
    await expect(runScan()).rejects.toThrow('ERR_NAME_NOT_RESOLVED');
  });
});

describe('pages that are not HTML', () => {
  it.each([
    ['text/plain; charset=utf-8', 0],
    ['text/html; charset=utf-8', 1],
  ])('runs the SEO check on %s %i times', async (contentType, calls) => {
    browser.context.newPage.mockImplementationOnce(() => {
      const page = browser.makePage();
      page.goto.mockResolvedValue({ status: () => 200, headers: () => ({ 'content-type': contentType }) });
      browser.pages.push(page);
      return Promise.resolve(page);
    });
    const seo = createDetector('seo');
    const other = createDetector();
    const registry = new DetectorRegistry();
    registry.register(seo);
    registry.register(other);
    await new Scanner(registry).scan({
      url: ROOT,
      crawler: { maxDepth: 0, maxPages: 1, rateLimitMs: 0 },
      assetBlocking: { enabled: false },
      progressFormat: 'minimal',
    });
    expect(seo.scan).toHaveBeenCalledTimes(calls);
    expect(other.scan).toHaveBeenCalledTimes(1);
  });
});

describe('cleanup', () => {
  it('never throws when page, context and browser are already gone', async () => {
    browser.context.newPage.mockImplementationOnce(() => {
      const page = browser.makePage();
      page.goto.mockResolvedValue({ status: () => 200 });
      page.close.mockRejectedValue(new Error(GONE));
      browser.pages.push(page);
      return Promise.resolve(page);
    });
    browser.context.close.mockRejectedValue(new Error(GONE));
    browser.close.mockRejectedValue(new Error(GONE));

    const results = await runScan({ crawler: { maxDepth: 0, maxPages: 1, rateLimitMs: 0 } });
    expect(results.summary.pagesScanned).toBe(1);
  });

  it('does not mask the scan error with a cleanup error', async () => {
    browser.context.newPage.mockImplementationOnce(() => {
      const page = browser.makePage();
      page.goto.mockRejectedValue(new Error('net::ERR_FAILED'));
      page.close.mockRejectedValue(new Error(GONE));
      browser.pages.push(page);
      return Promise.resolve(page);
    });
    browser.close.mockRejectedValue(new Error(GONE));
    await expect(runScan()).rejects.toThrow('ERR_FAILED');
  });
});

describe('global scan deadline', () => {
  it('closes a retry browser that finishes launching after the deadline', async () => {
    browser.context.newPage.mockImplementationOnce(() => {
      const page = browser.makePage();
      page.goto.mockRejectedValue(new Error('page.goto: Page crashed'));
      browser.pages.push(page);
      return Promise.resolve(page);
    });
    const late = { close: vi.fn().mockResolvedValue(undefined), newContext: vi.fn() };
    vi.mocked(chromium.launch)
      .mockResolvedValueOnce(browser as never)
      .mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(late as never), 120)));

    const results = await runScan({ timeouts: { scan: 40 } });

    expect(results.deadlineExceeded).toBe(true);
    expect(late.close).toHaveBeenCalledTimes(1);
    expect(late.newContext).not.toHaveBeenCalled();
  });

  it('stops a hung scan, returns partial results and closes the browser', async () => {
    browser.context.newPage.mockImplementationOnce(() => {
      const page = browser.makePage();
      // Never settles on its own; only closing the browser releases it.
      page.goto.mockImplementation(
        () => new Promise((_, reject) => {
          browser.close.mockImplementationOnce(() => {
            reject(new Error('Target closed'));
            return Promise.resolve();
          });
        }),
      );
      browser.pages.push(page);
      return Promise.resolve(page);
    });

    const started = Date.now();
    const results = await runScan({ timeouts: { scan: 200 } });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(results.summary.pagesScanned).toBe(0);
    expect(results.deadlineExceeded).toBe(true);
    expect(browser.close).toHaveBeenCalled();
  });
});
