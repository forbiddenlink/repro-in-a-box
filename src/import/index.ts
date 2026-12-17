/**
 * Import an externally captured bug (HAR 1.2, optional console log and steps) as a
 * repro-in-a-box bundle. No browser is needed to import; replay validation is opt-in.
 */
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import AdmZip from 'adm-zip';
import { createBundle } from '../bundler/index.js';
import { IssueCategory, IssueSeverity, type Issue } from '../detectors/base.js';
import type { PageScanResult, ScanResults } from '../scanner/index.js';

const MAX_HAR_BYTES = 100 * 1024 * 1024;
const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const REDACTED = '[REDACTED]';

export class HarImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HarImportError';
  }
}

// ---- Types (only the HAR fields this tool reads) ----

interface HarNameValue {
  name: string;
  value?: string;
  [key: string]: unknown;
}

export interface HarEntry {
  pageref?: string;
  request: {
    method: string;
    url: string;
    headers?: HarNameValue[];
    queryString?: HarNameValue[];
    cookies?: HarNameValue[];
    postData?: { text?: string; params?: HarNameValue[]; [key: string]: unknown };
    [key: string]: unknown;
  };
  response: {
    status: number;
    statusText?: string;
    headers?: HarNameValue[];
    cookies?: HarNameValue[];
    content?: { text?: string; mimeType?: string; [key: string]: unknown };
    _error?: string;
    _failureText?: string;
    [key: string]: unknown;
  };
  _error?: string;
  [key: string]: unknown;
}

export interface Har {
  log: {
    version?: string;
    entries: HarEntry[];
    pages?: { id?: string; title?: string; [key: string]: unknown }[];
    [key: string]: unknown;
  };
}

export interface ConsoleEntry {
  level: string;
  text: string;
  url?: string;
  timestamp?: string | number;
}

export interface FailingRequest {
  method: string;
  url: string;
  status: number;
  statusText?: string;
  error?: string;
  pageUrl: string;
}

export interface Redactions {
  headers: number;
  cookies: number;
  queryParams: number;
  bodyFields: number;
}

export interface CaptureSummary {
  pageUrls: string[];
  totalRequests: number;
  failingRequests: FailingRequest[];
  consoleErrors: ConsoleEntry[];
}

export interface ImportSummary extends CaptureSummary {
  redactions: Redactions;
  hasSteps: boolean;
}

// ---- Parsing and validation ----

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseHar(raw: string): Har {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new HarImportError('Invalid HAR: the file is not valid JSON.');
  }
  if (!isObj(data) || !isObj(data.log)) {
    throw new HarImportError('Invalid HAR: expected a top-level "log" object (HAR 1.2).');
  }
  const log = data.log;
  if (!Array.isArray(log.entries)) {
    throw new HarImportError('Invalid HAR: "log.entries" must be an array.');
  }
  const problems: string[] = [];
  log.entries.forEach((entry: unknown, i: number) => {
    if (!isObj(entry)) {
      problems.push(`entries[${i}] must be an object`);
      return;
    }
    const { request, response } = entry;
    if (!isObj(request)) {
      problems.push(`entries[${i}].request must be an object`);
    } else {
      if (typeof request.method !== 'string') problems.push(`entries[${i}].request.method must be a string`);
      if (typeof request.url !== 'string') problems.push(`entries[${i}].request.url must be a string`);
    }
    if (!isObj(response)) {
      problems.push(`entries[${i}].response must be an object`);
    } else if (typeof response.status !== 'number') {
      problems.push(`entries[${i}].response.status must be a number`);
    }
  });
  if (problems.length > 0) {
    const shown = problems.slice(0, 10).join('; ');
    const more = problems.length > 10 ? `; and ${problems.length - 10} more` : '';
    throw new HarImportError(`Invalid HAR: ${shown}${more}.`);
  }
  return data as unknown as Har;
}

const ERROR_LEVELS = new Set(['error', 'severe', 'fatal', 'assert']);

/**
 * Accepts an array of entries or an object holding the array under `entries`, `logs`
 * or `messages`. Each entry needs a text field (`text` or `message`); the level comes
 * from `level`, `type` or `severity`.
 */
export function parseConsoleLog(raw: string): ConsoleEntry[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new HarImportError('Invalid console log: the file is not valid JSON.');
  }
  const list = Array.isArray(data)
    ? data
    : isObj(data)
      ? (data.entries ?? data.logs ?? data.messages)
      : undefined;
  if (!Array.isArray(list)) {
    throw new HarImportError(
      'Invalid console log: expected a JSON array, or an object with an "entries", "logs" or "messages" array.',
    );
  }
  const out: ConsoleEntry[] = [];
  for (const item of list) {
    if (!isObj(item)) continue;
    const text = item.text ?? item.message;
    if (typeof text !== 'string') continue;
    const level = String(item.level ?? item.type ?? item.severity ?? 'log').toLowerCase();
    const entry: ConsoleEntry = { level, text: redactText(text) };
    if (typeof item.url === 'string') entry.url = redactUrl(item.url);
    if (typeof item.timestamp === 'string' || typeof item.timestamp === 'number') {
      entry.timestamp = item.timestamp;
    }
    out.push(entry);
  }
  return out;
}

// ---- Redaction ----

const SENSITIVE_HEADER = /(api[-_]?key|token|secret|passw(or)?d|auth|cookie|session|csrf|xsrf)/i;
const SENSITIVE_KEY = /(api[-_]?key|apikey|token|secret|passw(or)?d|auth|session|signature|^key$)/i;

function isSensitiveKey(rawKey: string): boolean {
  let key = rawKey;
  try {
    key = decodeURIComponent(rawKey);
  } catch {
    // keep the raw key
  }
  return SENSITIVE_KEY.test(key);
}

/** Masks the value of sensitive `key=value` pairs in a query or fragment string. */
function maskPairs(part: string): string {
  return part
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      return eq > 0 && isSensitiveKey(pair.slice(0, eq)) ? `${pair.slice(0, eq)}=${REDACTED}` : pair;
    })
    .join('&');
}

/**
 * Masks credentials and secret-looking values in the query and fragment of a URL string.
 * Works on absolute, relative and unparsable strings and keeps the original form.
 * `onChange` is called once when something was masked.
 */
function redactUrl(raw: string, onChange?: () => void): string {
  // The WHATWG parser drops tab, CR and LF, so match on the same view of the string.
  let text = raw.replace(/[\t\n\r]/g, '');
  try {
    const u = new URL(raw);
    u.username = '';
    u.password = '';
    text = u.href;
  } catch {
    // Relative or unparsable: use the stripped raw string.
  }
  const hashAt = text.indexOf('#');
  const beforeHash = hashAt >= 0 ? text.slice(0, hashAt) : text;
  const hash = hashAt >= 0 ? text.slice(hashAt + 1) : undefined;
  const queryAt = beforeHash.indexOf('?');
  const base = queryAt >= 0 ? beforeHash.slice(0, queryAt) : beforeHash;
  const query = queryAt >= 0 ? beforeHash.slice(queryAt + 1) : undefined;
  const out =
    base +
    (query !== undefined ? `?${maskPairs(query)}` : '') +
    (hash !== undefined ? `#${maskPairs(hash)}` : '');
  if (out !== raw) onChange?.();
  return out;
}

function redactText(text: string): string {
  return text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g, `$1 ${REDACTED}`);
}

function redactJsonValue(value: unknown, counter: { n: number }): unknown {
  if (Array.isArray(value)) return value.map((v) => redactJsonValue(v, counter));
  if (isObj(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(k) && v !== null && typeof v !== 'object') {
        out[k] = REDACTED;
        counter.n++;
      } else {
        out[k] = redactJsonValue(v, counter);
      }
    }
    return out;
  }
  return value;
}

function redactBody(text: string, r: Redactions): string {
  try {
    const counter = { n: 0 };
    const redacted = redactJsonValue(JSON.parse(text), counter);
    r.bodyFields += counter.n;
    return counter.n > 0 ? JSON.stringify(redacted) : text;
  } catch {
    return text; // not JSON: left as is, and documented in the summary
  }
}

/**
 * Returns a deep copy with sensitive headers, cookies, query parameters and JSON body
 * fields replaced by [REDACTED]. The input is not modified.
 */
export function redactHar(input: Har): { har: Har; redactions: Redactions } {
  const har = structuredClone(input);
  const r: Redactions = { headers: 0, cookies: 0, queryParams: 0, bodyFields: 0 };

  const headers = (list?: HarNameValue[]) => {
    for (const h of list ?? []) {
      if (typeof h.name === 'string' && SENSITIVE_HEADER.test(h.name)) {
        h.value = REDACTED;
        r.headers++;
      }
    }
  };
  const cookies = (list?: HarNameValue[]) => {
    for (const c of list ?? []) {
      c.value = REDACTED;
      r.cookies++;
    }
  };

  for (const page of har.log.pages ?? []) {
    if (typeof page.title === 'string') page.title = redactUrl(page.title, () => r.queryParams++);
  }

  for (const { request, response } of har.log.entries) {
    headers(request.headers);
    headers(response.headers);
    cookies(request.cookies);
    cookies(response.cookies);

    for (const q of request.queryString ?? []) {
      if (typeof q.name === 'string' && SENSITIVE_KEY.test(q.name)) {
        q.value = REDACTED;
        r.queryParams++;
      }
    }
    request.url = redactUrl(request.url, () => r.queryParams++);
    if (typeof response.redirectURL === 'string') {
      response.redirectURL = redactUrl(response.redirectURL, () => r.queryParams++);
    }
    for (const h of [...(request.headers ?? []), ...(response.headers ?? [])]) {
      if (typeof h.name === 'string' && /^(referer|location|origin)$/i.test(h.name) && typeof h.value === 'string') {
        h.value = redactUrl(h.value, () => r.queryParams++);
      }
    }

    for (const p of request.postData?.params ?? []) {
      if (typeof p.name === 'string' && SENSITIVE_KEY.test(p.name)) {
        p.value = REDACTED;
        r.bodyFields++;
      }
    }
    if (request.postData && typeof request.postData.text === 'string') {
      request.postData.text = redactBody(request.postData.text, r);
    }
    if (response.content && typeof response.content.text === 'string') {
      response.content.text = redactBody(response.content.text, r);
    }
  }
  return { har, redactions: r };
}

// ---- Summary ----

function httpUrlOrUndefined(s: unknown): string | undefined {
  if (typeof s !== 'string') return undefined;
  // Reject whitespace and control characters so the value is safe to carry into scripts.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional control-character check
  if (/[\s\u0000-\u001f\u007f]/.test(s)) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

function isDocument(e: HarEntry): boolean {
  const type = (e as { _resourceType?: unknown })._resourceType;
  if (typeof type === 'string') return type.toLowerCase() === 'document';
  return /text\/html/i.test(e.response.content?.mimeType ?? '');
}

export function summarizeCapture(har: Har, consoleEntries: ConsoleEntry[]): CaptureSummary {
  const entries = har.log.entries;
  const pageById = new Map<string, string>();
  const pageUrls: string[] = [];
  for (const p of har.log.pages ?? []) {
    const url = httpUrlOrUndefined(p.title);
    if (url) {
      if (typeof p.id === 'string') pageById.set(p.id, url);
      if (!pageUrls.includes(url)) pageUrls.push(url);
    }
  }
  if (pageUrls.length === 0) {
    const doc = entries.find(isDocument) ?? entries[0];
    const url = doc && httpUrlOrUndefined(doc.request.url);
    if (url) pageUrls.push(url);
  }
  const fallbackPage = pageUrls[0] ?? '';

  const failingRequests: FailingRequest[] = [];
  for (const e of entries) {
    const error = e.response._error ?? e.response._failureText ?? e._error;
    const failed = e.response.status >= 400 || e.response.status === 0 || typeof error === 'string';
    if (!failed) continue;
    const item: FailingRequest = {
      method: e.request.method,
      url: e.request.url,
      status: e.response.status,
      pageUrl: (e.pageref && pageById.get(e.pageref)) || fallbackPage,
    };
    if (e.response.statusText) item.statusText = e.response.statusText;
    if (typeof error === 'string') item.error = error;
    failingRequests.push(item);
  }

  return {
    pageUrls,
    totalRequests: entries.length,
    failingRequests,
    consoleErrors: consoleEntries.filter((c) => ERROR_LEVELS.has(c.level)),
  };
}

// ---- Conversion to the existing scan-results shape ----

function toScanResults(summary: CaptureSummary): ScanResults {
  const now = Date.now();
  const primary = summary.pageUrls[0] ?? 'https://example.com';
  const pageUrls = summary.pageUrls.length > 0 ? summary.pageUrls : [primary];

  const issuesByPage = new Map<string, Issue[]>(pageUrls.map((u) => [u, []]));
  for (const f of summary.failingRequests) {
    const page = issuesByPage.has(f.pageUrl) ? f.pageUrl : primary;
    const what = f.error ? `failed (${f.error})` : `returned ${f.status}`;
    issuesByPage.get(page)?.push({
      type: f.error ? 'network-error' : 'http-error',
      message: `${f.method} ${f.url} ${what}`,
      severity: f.status >= 400 && f.status < 500 ? IssueSeverity.WARNING : IssueSeverity.ERROR,
      category: IssueCategory.NETWORK,
      url: f.url,
      timestamp: now,
    });
  }
  for (const c of summary.consoleErrors) {
    issuesByPage.get(primary)?.push({
      type: 'console-error',
      message: c.text,
      severity: IssueSeverity.ERROR,
      category: /error|uncaught/i.test(c.text) ? IssueCategory.JAVASCRIPT : IssueCategory.CONSOLE,
      url: c.url ?? primary,
      timestamp: now,
    });
  }

  const byCategory: Record<string, number> = {};
  const bySeverity: Record<string, number> = {};
  const pages: PageScanResult[] = pageUrls.map((url) => {
    const issues = issuesByPage.get(url) ?? [];
    const pc: Record<string, number> = {};
    const ps: Record<string, number> = {};
    for (const i of issues) {
      pc[i.category] = (pc[i.category] ?? 0) + 1;
      ps[i.severity] = (ps[i.severity] ?? 0) + 1;
      byCategory[i.category] = (byCategory[i.category] ?? 0) + 1;
      bySeverity[i.severity] = (bySeverity[i.severity] ?? 0) + 1;
    }
    return {
      url,
      depth: 0,
      detectorResults: [
        { detector: 'har-import', url, startTime: now, endTime: now, duration: 0, issues },
      ],
      summary: { totalIssues: issues.length, byCategory: pc, bySeverity: ps },
    };
  });

  return {
    timestamp: new Date(now).toISOString(),
    url: primary,
    config: { url: primary, headless: true },
    pages,
    summary: {
      pagesScanned: pages.length,
      totalIssues: pages.reduce((n, p) => n + p.summary.totalIssues, 0),
      duration: 'imported',
      byCategory,
      bySeverity,
    },
  };
}

// ---- Import ----

export interface ImportOptions {
  harPath: string;
  consolePath?: string;
  stepsPath?: string;
  outDir?: string;
}

export interface ImportResult {
  bundlePath: string;
  summary: ImportSummary;
  /** Human-readable summary, also suitable as an MCP tool response. */
  text: string;
}

async function readCapped(file: string, max: number, label: string): Promise<string> {
  try {
    const stat = await fs.stat(file);
    if (stat.size > max) {
      throw new HarImportError(`${label} is too large (${stat.size} bytes, limit ${max}).`);
    }
    return await fs.readFile(file, 'utf-8');
  } catch (error) {
    if (error instanceof HarImportError) throw error;
    throw new HarImportError(`Cannot read ${label}: ${file}`);
  }
}

export function formatImportSummary(s: ImportSummary, bundlePath: string): string {
  const lines: string[] = [];
  lines.push('Imported capture');
  lines.push(`Bundle: ${bundlePath}`);
  lines.push(`Page URL(s): ${s.pageUrls.length > 0 ? s.pageUrls.join(', ') : 'none found'}`);
  lines.push(`Requests: ${s.totalRequests}`);
  if (s.failingRequests.length === 0) {
    lines.push('No failing requests (status >= 400 or network errors) found.');
  } else {
    lines.push(`Failing requests (${s.failingRequests.length}):`);
    for (const f of s.failingRequests) {
      lines.push(`  - ${f.method} ${f.url} -> ${f.error ?? f.status}`);
    }
  }
  if (s.consoleErrors.length === 0) {
    lines.push('Console errors: none');
  } else {
    lines.push(`Console errors (${s.consoleErrors.length}):`);
    for (const c of s.consoleErrors) lines.push(`  - ${c.text}`);
  }
  if (s.hasSteps) lines.push('Steps: included as steps.md');
  const r = s.redactions;
  lines.push(
    `Sensitive data redacted before writing the bundle: ${r.headers} headers, ${r.cookies} cookies, ` +
      `${r.queryParams} query parameters, ${r.bodyFields} JSON body fields. ` +
      'Non-JSON bodies are not scanned, so review them before sharing.',
  );
  return lines.join('\n');
}

export async function importCapture(options: ImportOptions): Promise<ImportResult> {
  const har = parseHar(await readCapped(options.harPath, MAX_HAR_BYTES, 'HAR file'));
  const consoleEntries = options.consolePath
    ? parseConsoleLog(await readCapped(options.consolePath, MAX_TEXT_BYTES, 'console log'))
    : [];
  const steps = options.stepsPath
    ? redactText(await readCapped(options.stepsPath, MAX_TEXT_BYTES, 'steps file'))
    : undefined;

  const { har: safeHar, redactions } = redactHar(har);
  const capture = summarizeCapture(safeHar, consoleEntries);
  const summary: ImportSummary = { ...capture, redactions, hasSteps: steps !== undefined };
  const scanResults = toScanResults(capture);

  const outDir = options.outDir ?? process.cwd();
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'repro-import-'));
  try {
    const tmpHar = path.join(tmp, 'recording.har');
    await fs.writeFile(tmpHar, JSON.stringify(safeHar));
    const host = (() => {
      try {
        return new URL(scanResults.url).hostname.replace(/[^a-z0-9.-]/gi, '-');
      } catch {
        return 'capture';
      }
    })();
    const name = `repro-import-${host}-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
    const bundle = await createBundle({
      scanResults,
      harPath: tmpHar,
      outputDir: outDir,
      outputName: name,
    });

    const zip = new AdmZip(bundle.bundlePath);
    zip.addFile('import-summary.json', Buffer.from(JSON.stringify(summary, null, 2)));
    if (steps !== undefined) zip.addFile('steps.md', Buffer.from(steps));
    if (consoleEntries.length > 0) {
      zip.addFile('console.json', Buffer.from(JSON.stringify(consoleEntries, null, 2)));
    }
    zip.writeZip(bundle.bundlePath);

    return { bundlePath: bundle.bundlePath, summary, text: formatImportSummary(summary, bundle.bundlePath) };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

// ---- Opt-in replay validation (launches a browser) ----

export interface ReplayCheck {
  reproduced: boolean;
  score: number;
  threshold: number;
  runs: number;
  successfulRuns: number;
}

/**
 * Replays the imported HAR in a browser via the existing validator. The replayer is
 * loaded lazily so a plain import never loads Playwright.
 */
export async function validateImport(
  bundlePath: string,
  opts: { runs?: number; threshold?: number } = {},
): Promise<ReplayCheck> {
  const runs = opts.runs ?? 3;
  const threshold = opts.threshold ?? 70;
  const { validateReproducibility } = await import('../determinism/replayer.js');
  const result = await validateReproducibility({ bundlePath, runs });
  return {
    reproduced: result.reproducibilityScore >= threshold,
    score: result.reproducibilityScore,
    threshold,
    runs: result.summary.totalRuns,
    successfulRuns: result.summary.successfulRuns,
  };
}

export function formatReplayCheck(c: ReplayCheck): string {
  return (
    `Replay validation: ${c.reproduced ? 'REPRODUCED' : 'NOT REPRODUCED'} ` +
    `(score ${c.score.toFixed(1)}%, threshold ${c.threshold}%, ${c.successfulRuns}/${c.runs} runs succeeded)`
  );
}
