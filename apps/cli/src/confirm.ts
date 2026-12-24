import { createInterface } from "node:readline/promises";

import { UsageError } from "./output.js";

export interface ConfirmOptions {
  readonly confirmFlag: boolean;
  readonly description: string;
  readonly interactive: boolean;
  readonly prompt: (question: string) => Promise<string>;
}

/**
 * Destructive commands need `--confirm` or an interactive "y". This is a
 * guardrail against typos and pasted commands, not a security control: the
 * server's authorization check is what actually decides whether the action
 * is allowed, and a script can always pass --confirm.
 *
 * Without a TTY and without the flag we refuse rather than assume "yes",
 * because a pipeline that silently proceeds is the failure being guarded
 * against.
 */
export async function requireConfirmation(options: ConfirmOptions): Promise<void> {
  if (options.confirmFlag) return;
  if (!options.interactive) {
    throw new UsageError(
      `Refusing to ${options.description} without confirmation. Re-run with --confirm.`,
    );
  }
  const answer = await options.prompt(`${options.description}? [y/N] `);
  if (!/^y(es)?$/i.test(answer.trim())) throw new UsageError("Aborted.");
}

export async function promptOnStdio(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}
