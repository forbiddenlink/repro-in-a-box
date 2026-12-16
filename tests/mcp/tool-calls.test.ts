/**
 * Calls the MCP tools through the protocol (in-memory client and server), the way an
 * agent does. Covers dispatch, argument validation and the success paths of
 * validate_reproduction and diff_scans. scan_site is not run here: it launches a browser.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, symlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { existsSync } from 'fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

vi.mock('../../src/determinism/replayer.js', () => ({
  validateReproducibility: vi.fn(),
}));

import { ReproMcpServer } from '../../src/mcp/server';
import { validateReproducibility } from '../../src/determinism/replayer.js';

const issue = (message: string, selector = 'main') => ({
  type: 'js-error',
  message,
  severity: 'high',
  category: 'javascript',
  url: 'https://example.test/',
  selector,
});

const scan = (issues: ReturnType<typeof issue>[]) => ({
  timestamp: '2026-01-01T00:00:00.000Z',
  url: 'https://example.test/',
  config: {},
  pages: [
    {
      url: 'https://example.test/',
      depth: 0,
      detectorResults: [{ detectorId: 'console-errors', issues }],
      summary: { totalIssues: issues.length, byCategory: {}, bySeverity: {} },
    },
  ],
  summary: { pagesScanned: 1, totalIssues: issues.length, duration: '1s', byCategory: {}, bySeverity: {} },
});

const replay = (score: number) => ({
  reproducibilityScore: score,
  originalScan: { summary: { totalIssues: 4 } },
  summary: {
    totalRuns: 3,
    successfulRuns: 3,
    averageIssuesFound: 4,
    consistentIssues: 4,
    inconsistentIssues: 0,
  },
});

let dir: string;
let client: Client;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'repro-mcp-'));
  vi.spyOn(process, 'cwd').mockReturnValue(dir);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = new ReproMcpServer();
  await (server as any).server.connect(serverTransport);
  client = new Client({ name: 'test', version: '0.0.0' }, { capabilities: {} });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close();
  vi.restoreAllMocks();
  vi.mocked(validateReproducibility).mockReset();
  rmSync(dir, { recursive: true, force: true });
});

const text = (res: any): string => res.content[0].text;

describe('tools/list', () => {
  it('lists the tools an agent can call', async () => {
    const { tools } = await client.listTools();
    expect(tools.map(t => t.name).sort()).toEqual(['diff_scans', 'import_capture', 'scan_site', 'validate_reproduction']);
  });
});

describe('tools/call dispatch', () => {
  it('rejects an unknown tool', async () => {
    await expect(client.callTool({ name: 'nope', arguments: {} })).rejects.toThrow(/Unknown tool/);
  });

  it('returns a readable tool error when arguments fail validation', async () => {
    const bad = await client.callTool({
      name: 'validate_reproduction',
      arguments: { bundlePath: 'b.zip', runs: 99 },
    });
    expect(bad.isError).toBe(true);
    expect((bad.content as { text: string }[])[0].text).toMatch(/Invalid arguments for validate_reproduction.*runs/);
  });

  it('names the missing fields when diff_scans gets the wrong argument names', async () => {
    const res = await client.callTool({
      name: 'diff_scans',
      arguments: { scan1Path: 'a.json', scan2Path: 'b.json' },
    });
    expect(res.isError).toBe(true);
    const text = (res.content as { text: string }[])[0].text;
    expect(text).toContain('Invalid arguments for diff_scans');
    expect(text).toContain('baselinePath');
    expect(text).toContain('comparisonPath');
    expect(text).not.toContain('"code"');
  });
});

describe('validate_reproduction', () => {
  it('passes at or above the default threshold and grades the score', async () => {
    vi.mocked(validateReproducibility).mockResolvedValue(replay(95) as any);
    const res: any = await client.callTool({ name: 'validate_reproduction', arguments: { bundlePath: 'b.zip' } });
    expect(res.isError).toBe(false);
    expect(text(res)).toContain('Reproducibility Score: 95.0%');
    expect(text(res)).toContain('PASSED');
    expect(text(res)).toContain('Excellent');
    expect(vi.mocked(validateReproducibility).mock.calls[0][0]).toEqual({
      bundlePath: join(dir, 'b.zip'),
      runs: 3,
    });
  });

  it('fails below a custom threshold', async () => {
    vi.mocked(validateReproducibility).mockResolvedValue(replay(75) as any);
    const res: any = await client.callTool({
      name: 'validate_reproduction',
      arguments: { bundlePath: 'b.zip', threshold: 80, runs: 5 },
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('FAILED');
    expect(text(res)).toContain('Threshold: 80%');
    expect(text(res)).toContain('Fair');
    expect(vi.mocked(validateReproducibility).mock.calls[0][0]).toMatchObject({ runs: 5 });
  });

  it('reports a replay failure as a tool error, not a crash', async () => {
    vi.mocked(validateReproducibility).mockRejectedValue(new Error('bundle is corrupt'));
    const res: any = await client.callTool({ name: 'validate_reproduction', arguments: { bundlePath: 'b.zip' } });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('Error validating reproduction: bundle is corrupt');
  });
});

describe('diff_scans', () => {
  it('reports added, removed and unchanged issues between two scan files', async () => {
    writeFileSync(join(dir, 'a.json'), JSON.stringify(scan([issue('kept'), issue('gone')])));
    writeFileSync(join(dir, 'b.json'), JSON.stringify(scan([issue('kept'), issue('new one')])));
    const res: any = await client.callTool({
      name: 'diff_scans',
      arguments: { baselinePath: 'a.json', comparisonPath: 'b.json' },
    });
    expect(res.isError).toBe(false);
    expect(text(res)).toContain('Match Rate: 50.0%');
    expect(text(res)).toContain('Added: 1');
    expect(text(res)).toContain('Removed: 1');
    expect(text(res)).toContain('new one');
    expect(text(res)).toContain('gone');
  });

  it('returns a tool error when a scan file is missing or not JSON', async () => {
    writeFileSync(join(dir, 'bad.json'), '{not json');
    const res: any = await client.callTool({
      name: 'diff_scans',
      arguments: { baselinePath: 'missing.json', comparisonPath: 'bad.json' },
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('Error comparing scans');
  });
});

describe('import_capture', () => {
  const fixture = (n: string) => resolve(__dirname, '../fixtures/har', n);

  const stage = (name: string) => {
    writeFileSync(join(dir, name), readFileSync(fixture(name)));
  };

  it('imports a HAR and returns the failing request summary', async () => {
    stage('failures.har');
    const res: any = await client.callTool({ name: 'import_capture', arguments: { harPath: 'failures.har' } });
    expect(res.isError).toBe(false);
    expect(text(res)).toContain('Failing requests (3)');
    expect(text(res)).toContain('https://shop.example.test/api/pay');
    expect(existsSync(join(dir, text(res).match(/Bundle: (.*)/)![1].replace(dir + '/', '')))).toBe(true);
    expect(vi.mocked(validateReproducibility)).not.toHaveBeenCalled();
  });

  it('reports a malformed HAR as a tool error', async () => {
    stage('malformed.har');
    const res: any = await client.callTool({ name: 'import_capture', arguments: { harPath: 'malformed.har' } });
    expect(res.isError).toBe(true);
    expect(text(res)).toContain('Invalid HAR');
  });

  it('rejects paths outside the working directory', async () => {
    const res: any = await client.callTool({ name: 'import_capture', arguments: { harPath: '../x.har' } });
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/escapes/);
  });

  it('rejects a symlink that escapes the root', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'repro-outside-'));
    try {
      writeFileSync(join(outside, 'secret.har'), readFileSync(fixture('failures.har')));
      symlinkSync(join(outside, 'secret.har'), join(dir, 'link.har'));
      const res: any = await client.callTool({ name: 'import_capture', arguments: { harPath: 'link.har' } });
      expect(res.isError).toBe(true);
      expect(text(res)).toMatch(/escapes/);
      stage('failures.har');
      symlinkSync(outside, join(dir, 'linkdir'));
      const res2: any = await client.callTool({
        name: 'import_capture',
        arguments: { harPath: 'failures.har', outDir: 'linkdir/sub' },
      });
      expect(res2.isError).toBe(true);
      expect(text(res2)).toMatch(/escapes/);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('only accepts .md and .txt steps files', async () => {
    stage('failures.har');
    writeFileSync(join(dir, 'steps.json'), '{}');
    const res: any = await client.callTool({
      name: 'import_capture',
      arguments: { harPath: 'failures.har', stepsPath: 'steps.json' },
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/\.md or \.txt/);
    writeFileSync(join(dir, 'steps.txt'), '1. go');
    const ok: any = await client.callTool({
      name: 'import_capture',
      arguments: { harPath: 'failures.har', stepsPath: 'steps.txt' },
    });
    expect(ok.isError).toBe(false);
  });

  it('checks the steps extension on the resolved path, not the input path', async () => {
    stage('failures.har');
    writeFileSync(join(dir, 'secret.env'), 'TOKEN=abc');
    symlinkSync(join(dir, 'secret.env'), join(dir, 'notes.md'));
    const res: any = await client.callTool({
      name: 'import_capture',
      arguments: { harPath: 'failures.har', stepsPath: 'notes.md' },
    });
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/\.md or \.txt/);
  });

  it('replays only when validate is true (replayer mocked)', async () => {
    stage('failures.har');
    vi.mocked(validateReproducibility).mockResolvedValue(replay(95) as any);
    const res: any = await client.callTool({
      name: 'import_capture',
      arguments: { harPath: 'failures.har', validate: true },
    });
    expect(res.isError).toBe(false);
    expect(text(res)).toContain('REPRODUCED');
    expect(vi.mocked(validateReproducibility)).toHaveBeenCalledTimes(1);
  });
});
