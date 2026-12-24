import type { VerixaClient } from "@verixa/sdk";

import { UsageError, type OutputFormat, type Row } from "./output.js";

/** Everything a command may touch. Injected so tests never need a real terminal. */
export interface CommandContext {
  readonly client: VerixaClient;
  readonly format: OutputFormat;
  readonly flags: Readonly<Record<string, string | boolean | undefined>>;
  readonly positionals: readonly string[];
  readonly interactive: boolean;
  readonly prompt: (question: string) => Promise<string>;
}

export interface CommandResult {
  readonly rows: readonly Row[];
  readonly columns: readonly string[];
}

export interface Command {
  readonly name: string;
  readonly summary: string;
  readonly usage: string;
  readonly run: (context: CommandContext) => Promise<CommandResult>;
}

export function requireArg(context: CommandContext, index: number, name: string): string {
  const value = context.positionals[index];
  if (value === undefined || value === "") {
    throw new UsageError(`Missing <${name}>.`);
  }
  return value;
}

export function requireFlag(context: CommandContext, name: string): string {
  const value = context.flags[name];
  if (typeof value !== "string" || value === "") {
    throw new UsageError(`Missing --${name}.`);
  }
  return value;
}
