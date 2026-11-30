/**
 * Guards MCP Registry metadata: server.json, package.json and mcpName must agree,
 * otherwise `mcp-publisher publish` fails npm package validation.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8'));
const server = JSON.parse(readFileSync(join(root, 'server.json'), 'utf-8'));

describe('server.json', () => {
  it('uses the official schema URL', () => {
    expect(server.$schema).toMatch(
      /^https:\/\/static\.modelcontextprotocol\.io\/schemas\/[\d-]+\/server\.schema\.json$/
    );
  });

  it('name matches package.json mcpName and uses the GitHub namespace', () => {
    expect(pkg.mcpName).toBe(server.name);
    expect(server.name).toMatch(/^io\.github\.forbiddenlink\/[a-z0-9-]+$/);
  });

  it('keeps versions in sync with package.json', () => {
    expect(server.version).toBe(pkg.version);
    expect(server.packages).toHaveLength(1);
    expect(server.packages[0].version).toBe(pkg.version);
  });

  it('points at the published npm package and starts the MCP server over stdio', () => {
    const [p] = server.packages;
    expect(p.registryType).toBe('npm');
    expect(p.identifier).toBe(pkg.name);
    expect(p.transport).toEqual({ type: 'stdio' });
    expect(p.packageArguments).toEqual([{ type: 'positional', value: 'mcp' }]);
    expect(Object.keys(pkg.bin)).toContain('repro');
  });

  it('keeps description within the registry 100 character limit', () => {
    expect(server.description.length).toBeLessThanOrEqual(100);
  });
});
