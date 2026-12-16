import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { execFileSync, spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import AdmZip from 'adm-zip';
import { importCapture, parseConsoleLog, parseHar, redactHar, summarizeCapture } from '../../src/import/index.js';

const harWith = (title: string, docUrl = 'https://safe.test/') =>
  JSON.stringify({
    log: {
      version: '1.2',
      pages: [{ id: 'p1', title }],
      entries: [
        {
          pageref: 'p1',
          request: { method: 'GET', url: docUrl, headers: [], queryString: [] },
          response: { status: 500, content: { mimeType: 'text/html' } },
        },
      ],
    },
  });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'repro-sec-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function scriptFor(title: string): Promise<{ script: string; path: string }> {
  const har = join(dir, 'in.har');
  writeFileSync(har, harWith(title));
  const out = join(dir, 'out');
  const res = await importCapture({ harPath: har, outDir: out });
  const zip = new AdmZip(res.bundlePath);
  const script = zip.readAsText('reproduce.sh');
  const path = join(dir, 'reproduce.sh');
  writeFileSync(path, script);
  return { script, path };
}

describe('reproduce.sh injection', () => {
  const hostile = [
    'https://x.test/$(touch${IFS}pwned)',
    'https://x.test/`touch pwned`',
    "https://x.test/';touch pwned;'",
    'https://x.test/"$(touch pwned)"',
  ];

  for (const title of hostile) {
    it(`cannot execute ${JSON.stringify(title)}`, async () => {
      const { path } = await scriptFor(title);
      execFileSync('bash', ['-n', path]);
      const cwd = mkdtempSync(join(tmpdir(), 'repro-run-'));
      try {
        spawnSync('bash', [path], { cwd, env: { PATH: '/usr/bin:/bin' }, timeout: 10000 });
        expect(existsSync(join(cwd, 'pwned'))).toBe(false);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    });
  }

  it('rejects whitespace and control characters in page URLs', async () => {
    for (const title of ['https://x.test/\ntouch pwned', 'https://x.test/a b', 'https://x.test/\u0007']) {
      const s = summarizeCapture(parseHar(harWith(title)), []);
      expect(s.pageUrls).toEqual(['https://safe.test/']);
    }
  });

  it('does not let a newline start a new command in comments', async () => {
    const { script } = await scriptFor('https://x.test/\nrm -rf ~');
    expect(script.split('\n').some((l) => l.startsWith('rm -rf'))).toBe(false);
  });

  it('single-quotes the URL and escapes embedded quotes', async () => {
    const { script } = await scriptFor("https://x.test/a'b");
    expect(script).toContain("'https://x.test/a'\\''b'");
  });
});

describe('secrets in URLs', () => {
  it('redacts query secrets in page titles and builds pageUrls from the redacted copy', () => {
    const { har } = redactHar(parseHar(harWith('https://x.test/p?token=SECRETT&ok=1')));
    expect(JSON.stringify(har)).not.toContain('SECRETT');
    const s = summarizeCapture(har, []);
    expect(s.pageUrls[0]).not.toContain('SECRETT');
    expect(s.pageUrls[0]).toContain('ok=1');
  });

  it('redacts credentials, referer, location and redirectURL', () => {
    const raw = JSON.stringify({
      log: {
        version: '1.2',
        entries: [
          {
            request: {
              method: 'GET',
              url: 'https://user:SECRETPW@x.test/a',
              headers: [{ name: 'Referer', value: 'https://x.test/?api_key=SECRETK' }],
            },
            response: {
              status: 302,
              redirectURL: 'https://x.test/b?access_token=SECRETR',
              headers: [{ name: 'Location', value: 'https://x.test/b?access_token=SECRETR' }],
            },
          },
        ],
      },
    });
    const { har } = redactHar(parseHar(raw));
    expect(JSON.stringify(har)).not.toMatch(/SECRET/);
  });

  it('redacts console entry URLs', () => {
    const e = parseConsoleLog('[{"level":"error","text":"x","url":"https://x.test/a.js?token=SECRETC"}]');
    expect(e[0].url).not.toContain('SECRETC');
  });

  it('keeps secrets out of the written bundle', async () => {
    const har = join(dir, 'in.har');
    writeFileSync(har, harWith('https://x.test/p?token=SECRETT'));
    const cons = join(dir, 'c.json');
    writeFileSync(cons, '[{"level":"error","text":"x","url":"https://x.test/a.js?token=SECRETC"}]');
    const res = await importCapture({ harPath: har, consolePath: cons, outDir: join(dir, 'o') });
    const zip = new AdmZip(res.bundlePath);
    for (const e of zip.getEntries()) expect(zip.readAsText(e)).not.toContain('SECRET');
  });
});

describe('relative and fragment URLs', () => {
  const consoleUrl = (u: string) =>
    parseConsoleLog(JSON.stringify([{ level: 'error', text: 'x', url: u }]))[0].url as string;

  it('masks secrets in relative URLs and keeps their form', () => {
    const out = consoleUrl('/me?token=SECRET&page=2');
    expect(out).not.toContain('SECRET');
    expect(out.startsWith('/me?')).toBe(true);
    expect(out).toContain('page=2');
  });

  it('masks secrets in a hash fragment', () => {
    expect(consoleUrl('https://x.test/cb#access_token=SECRET&state=ok')).not.toContain('SECRET');
    expect(consoleUrl('https://x.test/cb#access_token=SECRET&state=ok')).toContain('state=ok');
    expect(consoleUrl('/cb#access_token=SECRET')).not.toContain('SECRET');
  });

  it('masks secrets in strings that are not valid URLs', () => {
    expect(consoleUrl('http://[bad host/a?api_key=SECRET&b=1')).not.toContain('SECRET');
    expect(consoleUrl('no-scheme/path?password=SECRET')).not.toContain('SECRET');
  });

  it('masks keys that hide a tab, CR or LF inside the name', () => {
    expect(consoleUrl('/me?tok\ten=SECRET&a=1')).not.toContain('SECRET');
    expect(consoleUrl('https://x.test/p?tok\ten=SECRET&a=1')).not.toContain('SECRET');
    expect(consoleUrl('https://x.test/p#access_\ntoken=SECRET')).not.toContain('SECRET');
    expect(consoleUrl('http://[bad host/a?api\r_key=SECRET')).not.toContain('SECRET');
  });

  it('masks relative request URLs and referer values in a HAR', () => {
    const raw = JSON.stringify({
      log: {
        version: '1.2',
        entries: [
          {
            request: { method: 'GET', url: '/me?token=SECRET', headers: [{ name: 'Referer', value: '/a#access_token=SECRET' }] },
            response: { status: 401 },
          },
        ],
      },
    });
    expect(JSON.stringify(redactHar(parseHar(raw)).har)).not.toContain('SECRET');
  });
});
