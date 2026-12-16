import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import AdmZip from 'adm-zip';
import {
  parseHar,
  redactHar,
  summarizeCapture,
  parseConsoleLog,
  importCapture,
  HarImportError,
} from '../../src/import/index.js';

const fx = (name: string) => resolve(__dirname, '../fixtures/har', name);
const load = (name: string) => readFileSync(fx(name), 'utf-8');

describe('parseHar', () => {
  it('accepts a valid HAR 1.2 file', () => {
    const har = parseHar(load('failures.har'));
    expect(har.log.entries).toHaveLength(5);
  });

  it('rejects non-JSON input with a clear message', () => {
    expect(() => parseHar(load('not-json.har'))).toThrow(HarImportError);
    expect(() => parseHar(load('not-json.har'))).toThrow(/not valid JSON/);
  });

  it('rejects a missing log object', () => {
    expect(() => parseHar('{}')).toThrow(/log/);
  });

  it('lists every shape problem in a malformed HAR', () => {
    try {
      parseHar(load('malformed.har'));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(HarImportError);
      const msg = (e as Error).message;
      expect(msg).toContain('entries[0].request.url');
      expect(msg).toContain('entries[0].response.status');
      expect(msg).toContain('entries[1]');
    }
  });

  it('rejects entries that are not an array', () => {
    expect(() => parseHar('{"log":{"version":"1.2","entries":{}}}')).toThrow(/log\.entries/);
  });
});

describe('summarizeCapture', () => {
  it('finds failing requests, network errors and page URLs', () => {
    const s = summarizeCapture(parseHar(load('failures.har')), []);
    expect(s.pageUrls).toEqual(['https://shop.example.test/checkout']);
    expect(s.failingRequests.map((r) => [r.status, r.url])).toEqual([
      [500, 'https://shop.example.test/api/pay'],
      [404, 'https://shop.example.test/api/missing'],
      [0, 'https://cdn.example.test/lib.js'],
    ]);
    expect(s.failingRequests[2].error).toBe('net::ERR_CONNECTION_REFUSED');
  });

  it('reports nothing for a clean capture', () => {
    const s = summarizeCapture(parseHar(load('clean.har')), []);
    expect(s.failingRequests).toEqual([]);
    expect(s.consoleErrors).toEqual([]);
  });

  it('keeps only error-level console entries as errors', () => {
    const entries = parseConsoleLog(load('console.json'));
    expect(entries).toHaveLength(3);
    const s = summarizeCapture(parseHar(load('clean.har')), entries);
    expect(s.consoleErrors).toHaveLength(1);
    expect(s.consoleErrors[0].text).toContain('Cannot read properties');
  });
});

describe('parseConsoleLog', () => {
  it('accepts an object with an entries array', () => {
    const e = parseConsoleLog('{"entries":[{"type":"error","message":"boom"}]}');
    expect(e).toEqual([expect.objectContaining({ level: 'error', text: 'boom' })]);
  });

  it('rejects other shapes', () => {
    expect(() => parseConsoleLog('"hi"')).toThrow(HarImportError);
    expect(() => parseConsoleLog('nope')).toThrow(/not valid JSON/);
  });
});

describe('redactHar', () => {
  it('removes auth headers, cookies and secret query params', () => {
    const { har, redactions } = redactHar(parseHar(load('auth.har')));
    const text = JSON.stringify(har);
    expect(text).not.toContain('SECRET');
    expect(text).toContain('[REDACTED]');
    // non-sensitive data survives
    expect(text).toContain('Accept');
    expect(text).toContain('page=1');
    expect(redactions.headers).toBeGreaterThanOrEqual(4);
    expect(redactions.cookies).toBe(2);
    expect(redactions.queryParams).toBeGreaterThanOrEqual(1);
  });

  it('does not mutate its input', () => {
    const input = parseHar(load('auth.har'));
    redactHar(input);
    expect(JSON.stringify(input)).toContain('SECRETTOKEN');
  });
});

describe('importCapture', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'repro-import-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes a bundle with the standard layout plus the import summary', async () => {
    const res = await importCapture({
      harPath: fx('failures.har'),
      consolePath: fx('console.json'),
      stepsPath: fx('steps.txt'),
      outDir: dir,
    });
    expect(res.bundlePath.startsWith(dir)).toBe(true);
    const zip = new AdmZip(res.bundlePath);
    const names = zip.getEntries().map((e) => e.entryName);
    expect(names).toEqual(
      expect.arrayContaining([
        'scan-results.json',
        'recording.har',
        'reproduce.sh',
        'README.md',
        'import-summary.json',
        'steps.md',
      ]),
    );
    const scan = JSON.parse(zip.readAsText('scan-results.json'));
    expect(scan.url).toBe('https://shop.example.test/checkout');
    // 3 failing requests + 1 console error
    expect(scan.summary.totalIssues).toBe(4);
    expect(zip.readAsText('steps.md')).toContain('Click Pay');
    const summary = JSON.parse(zip.readAsText('import-summary.json'));
    expect(summary.failingRequests).toHaveLength(3);
    expect(summary.consoleErrors).toHaveLength(1);
    expect(res.summary.failingRequests).toHaveLength(3);
  });

  it('never writes secrets into the bundle and says so', async () => {
    const res = await importCapture({ harPath: fx('auth.har'), outDir: dir });
    const zip = new AdmZip(res.bundlePath);
    for (const e of zip.getEntries()) {
      expect(zip.readAsText(e)).not.toContain('SECRET');
    }
    expect(res.summary.redactions.headers).toBeGreaterThan(0);
    expect(res.text).toMatch(/redacted/i);
  });

  it('imports a clean capture with zero issues', async () => {
    const res = await importCapture({ harPath: fx('clean.har'), outDir: dir });
    expect(res.summary.failingRequests).toEqual([]);
    expect(res.text).toMatch(/No failing requests/);
  });

  it('fails clearly on a malformed HAR and writes nothing', async () => {
    await expect(importCapture({ harPath: fx('malformed.har'), outDir: dir })).rejects.toThrow(
      HarImportError,
    );
  });

  it('fails clearly on a missing file', async () => {
    await expect(importCapture({ harPath: join(dir, 'nope.har'), outDir: dir })).rejects.toThrow(
      /Cannot read/,
    );
  });
});
