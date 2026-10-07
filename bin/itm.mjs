#!/usr/bin/env node
import { buildProgram } from '../src/cli/index.mjs';
import { setLevel } from '../src/util/logger.mjs';

try {
  const program = buildProgram();
  // Applied in a preAction hook: setting it after parse() is too late, because
  // parse() is what runs the action that produces the output.
  program.hook('preAction', (thisCommand) => {
    const { logLevel } = thisCommand.optsWithGlobals();
    if (logLevel) setLevel(logLevel);
  });
  program.parse();
} catch (err) {
  process.stderr.write(`itm: ${err.message}\n`);
  process.exitCode = 1;
}
