import { Command } from 'commander';
import chalk from 'chalk';
import * as path from 'path';
import {
  importCapture,
  validateImport,
  formatReplayCheck,
  HarImportError,
} from '../../import/index.js';

export const importCommand = new Command('import')
  .description('Turn an externally captured bug (HAR 1.2, optional console log and steps) into a bundle')
  .argument('<har>', 'HAR file (Chrome DevTools "Save all as HAR with content")')
  .option('--console <file>', 'Console log JSON file (array of {level, text} entries)')
  .option('--steps <file>', 'Free-text file describing the steps to reproduce')
  .option('-o, --out <dir>', 'Output directory for the bundle (default: current directory)')
  .option('--validate', 'Replay the HAR in a browser and report whether the failure reproduces')
  .option('-r, --runs <number>', 'Replay runs for --validate', '3')
  .option('-t, --threshold <percent>', 'Minimum reproducibility score for --validate', '70')
  .action(
    async (
      har: string,
      options: {
        console?: string;
        steps?: string;
        out?: string;
        validate?: boolean;
        runs: string;
        threshold: string;
      },
    ) => {
      try {
        const result = await importCapture({
          harPath: path.resolve(har),
          consolePath: options.console ? path.resolve(options.console) : undefined,
          stepsPath: options.steps ? path.resolve(options.steps) : undefined,
          outDir: options.out ? path.resolve(options.out) : undefined,
        });
        console.log(result.text);

        if (options.validate) {
          console.log(chalk.dim('\nReplaying in a browser...'));
          const check = await validateImport(result.bundlePath, {
            runs: Number.parseInt(options.runs, 10),
            threshold: Number.parseFloat(options.threshold),
          });
          console.log(formatReplayCheck(check));
          if (!check.reproduced) process.exitCode = 1;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(chalk.red(error instanceof HarImportError ? message : `Import failed: ${message}`));
        process.exitCode = 2;
      }
    },
  );
