#!/usr/bin/env node
import { run } from "./cli.js";
import { promptOnStdio } from "./confirm.js";

process.exitCode = await run(process.argv.slice(2), {
  env: process.env,
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  interactive: process.stdin.isTTY === true && process.stderr.isTTY === true,
  prompt: promptOnStdio,
});
