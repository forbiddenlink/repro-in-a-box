import { describe, expect, it } from 'vitest';
import { mcpCommand } from '../../src/cli/commands/mcp';

describe('repro mcp command', () => {
  it('is registered as `mcp` with a description', () => {
    expect(mcpCommand.name()).toBe('mcp');
    expect(mcpCommand.description()).toMatch(/MCP server/);
  });
});
