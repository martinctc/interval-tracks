#!/usr/bin/env node
import { buildProgram } from '../src/cli/index.mjs';
import { setLevel } from '../src/util/logger.mjs';

try {
  const program = buildProgram();
  // Applied in a preAction hook: setting it after parse is too late, because
  // parsing is what runs the action that produces the output.
  program.hook('preAction', (thisCommand) => {
    const { logLevel } = thisCommand.optsWithGlobals();
    if (logLevel) setLevel(logLevel);
  });
  // parseAsync, not parse: every action here is async, and plain parse() returns
  // a promise this try/catch cannot see, so rejections escape as raw stack traces.
  await program.parseAsync(process.argv);
} catch (err) {
  const message = err?.message ?? String(err);
  process.stderr.write(`itm: ${message}\n`);
  if (process.env.ITM_DEBUG) process.stderr.write(`${err?.stack}\n`);
  process.exitCode = 1;
}