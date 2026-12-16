import { describe, expect, it } from 'vitest';
import { importCommand } from '../../src/cli/commands/import.js';

describe('Import Command', () => {
  it('is named import and takes a HAR argument', () => {
    expect(importCommand.name()).toBe('import');
    expect(importCommand.registeredArguments[0].name()).toBe('har');
    expect(importCommand.registeredArguments[0].required).toBe(true);
  });

  it('has the documented options', () => {
    const longs = importCommand.options.map((o) => o.long);
    expect(longs).toEqual(
      expect.arrayContaining(['--console', '--steps', '--out', '--validate', '--runs', '--threshold']),
    );
  });

  it('keeps replay opt-in', () => {
    const validate = importCommand.options.find((o) => o.long === '--validate');
    expect(validate?.defaultValue).toBeUndefined();
  });
});
