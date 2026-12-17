#!/usr/bin/env node
/**
 * Repro-in-a-Box CLI
 * Find bugs. Freeze them. Ship them.
 */
import { Command } from 'commander';
import { scanCommand } from './commands/scan.js';
import { validateCommand } from './commands/validate.js';
import { diffCommand } from './commands/diff.js';
import { initCommand } from './commands/init.js';
import { exportSummaryCommand } from './commands/export-summary.js';
import { mcpCommand } from './commands/mcp.js';
import { importCommand } from './commands/import.js';
import { VERSION } from './version.js';
import { registerGlobalErrorHandlers } from '../utils/errors.js';

// Register global error handlers for uncaught exceptions and unhandled rejections
registerGlobalErrorHandlers();

const program = new Command();

program
  .name('repro')
  .description('Find bugs. Freeze them. Ship them.')
  .version(VERSION);

// Init command: Interactive config wizard
program.addCommand(initCommand);

// Scan command: Detect issues on a site
program.addCommand(scanCommand);

// Validate command: Verify reproducibility via HAR replay
program.addCommand(validateCommand);

// Diff command: Compare two scan results
program.addCommand(diffCommand);

// Aggregate-only export: no scan, replay, or upload.
program.addCommand(exportSummaryCommand);

// Import command: turn an external HAR capture into a bundle
program.addCommand(importCommand);

// MCP command: start the MCP server over stdio.
program.addCommand(mcpCommand);

program.parse();
