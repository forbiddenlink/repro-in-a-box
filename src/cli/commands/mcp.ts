import { Command } from 'commander';

export const mcpCommand = new Command('mcp')
  .description('Start the MCP server over stdio (for Claude Code, Claude Desktop and other MCP clients)')
  .action(async () => {
    // Loaded lazily so other commands do not pay for MCP SDK startup.
    // Stdout is reserved for JSON-RPC; diagnostics go to stderr.
    const { ReproMcpServer } = await import('../../mcp/server.js');
    try {
      await new ReproMcpServer().start();
    } catch (error) {
      console.error('Failed to start MCP server:', error);
      process.exit(1);
    }
  });
