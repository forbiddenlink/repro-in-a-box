import * as fs from 'fs/promises';
import * as path from 'path';

/**
 * Resolve `userPath` and reject anything that escapes `root`.
 * Relative paths are resolved against `root` (default: cwd).
 */
export function resolveSafePath(userPath: string, root: string = process.cwd()): string {
  if (!userPath || typeof userPath !== 'string') {
    throw new Error('Path is required');
  }

  const rootResolved = path.resolve(root);
  const resolved = path.resolve(rootResolved, userPath);
  const relative = path.relative(rootResolved, resolved);

  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Path escapes allowed directory (${rootResolved}): ${userPath}`);
  }

  return resolved;
}

const HTTP_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * Parse and require an http(s) URL. file:, javascript:, etc. are rejected.
 */
export function assertHttpUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }

  if (!HTTP_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(`Only http(s) URLs are allowed, got ${parsed.protocol}`);
  }

  return parsed;
}

async function realpathOfDeepestExisting(target: string): Promise<string> {
  let current = target;
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(await fs.realpath(current), ...rest.reverse());
    } catch (error) {
      const parent = path.dirname(current);
      if (parent === current || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Like resolveSafePath, but also resolves symlinks (fs.realpath) and re-checks that the
 * real location is still under the real root. A path that does not exist yet is checked
 * through its deepest existing ancestor.
 */
export async function resolveSafeRealPath(
  userPath: string,
  root: string = process.cwd(),
): Promise<string> {
  const resolved = resolveSafePath(userPath, root);
  const realRoot = await fs.realpath(path.resolve(root));
  const real = await realpathOfDeepestExisting(resolved);
  const relative = path.relative(realRoot, real);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Path escapes allowed directory (${realRoot}): ${userPath}`);
  }
  return real;
}
