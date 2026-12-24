import { parseArgs } from "node:util";

import { AuthError, ForbiddenError, VerixaApiError, VerixaClient } from "@verixa/sdk";

import { orgsCreate, orgsList } from "./commands/orgs/index.js";
import { rolesAssign, rolesList, rolesRevoke } from "./commands/roles/index.js";
import { usersCreate, usersDisable, usersList } from "./commands/users/index.js";
import { authHeaders, resolveConfig } from "./config.js";
import type { Command } from "./context.js";
import { render, parseOutputFormat, UsageError } from "./output.js";

export const COMMANDS: readonly Command[] = [
  usersList,
  usersCreate,
  usersDisable,
  rolesList,
  rolesAssign,
  rolesRevoke,
  orgsList,
  orgsCreate,
];

/** Exit codes are part of the CLI contract: scripts branch on them. */
export const EXIT = { ok: 0, failure: 1, usage: 2, unauthenticated: 3, forbidden: 4 } as const;

export interface RunEnvironment {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly interactive: boolean;
  readonly prompt: (question: string) => Promise<string>;
  readonly fetch?: typeof globalThis.fetch;
}

function helpText(): string {
  const lines = COMMANDS.map((command) => `  ${command.usage.padEnd(70)} ${command.summary}`);
  return [
    "Usage: verixa <group> <command> [options]",
    "",
    "Commands:",
    ...lines,
    "",
    "Global options:",
    "  --api-url <url>      API base URL (or VERIXA_API_URL)",
    "  --output <format>    table (default) or json",
    "  --confirm            Confirm a destructive command without prompting",
    "",
    "Credentials come from VERIXA_TOKEN, VERIXA_USER_ID and VERIXA_ORG_ID.",
    "",
  ].join("\n");
}

export async function run(argv: readonly string[], environment: RunEnvironment): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        "api-url": { type: "string" },
        "user-id": { type: "string" },
        "org-id": { type: "string" },
        output: { type: "string" },
        confirm: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        email: { type: "string" },
        name: { type: "string" },
        role: { type: "string" },
        user: { type: "string" },
        organization: { type: "string" },
        limit: { type: "string" },
      },
    });

    const [group, action, ...rest] = positionals;
    if (values.help === true || group === undefined) {
      environment.stdout(helpText());
      return EXIT.ok;
    }
    const command = COMMANDS.find((candidate) => candidate.name === `${group} ${action ?? ""}`);
    if (command === undefined) {
      throw new UsageError(`Unknown command "${[group, action].filter(Boolean).join(" ")}".`);
    }
    const format = parseOutputFormat(values.output);
    const limit = values.limit;
    if (limit !== undefined && !/^[1-9][0-9]*$/.test(limit)) {
      throw new UsageError("--limit must be a positive integer.");
    }

    const config = resolveConfig(values, environment.env);
    const client = new VerixaClient({
      baseUrl: config.baseUrl,
      headers: authHeaders(config),
      ...(environment.fetch === undefined ? {} : { fetch: environment.fetch }),
    });
    const result = await command.run({
      client,
      format,
      flags: values,
      positionals: rest,
      interactive: environment.interactive,
      prompt: environment.prompt,
    });
    environment.stdout(render(format, result.rows, result.columns));
    return EXIT.ok;
  } catch (error) {
    return report(error, environment);
  }
}

function report(error: unknown, environment: RunEnvironment): number {
  if (error instanceof UsageError) {
    environment.stderr(`${error.message}\n`);
    return EXIT.usage;
  }
  // The server's decision is shown as-is. The CLI never retries with other
  // credentials or hides a 403, so the operator sees their real permissions.
  if (error instanceof ForbiddenError) {
    environment.stderr(`Permission denied: ${error.message}\n`);
    return EXIT.forbidden;
  }
  if (error instanceof AuthError) {
    environment.stderr(`Not authenticated: ${error.message}\n`);
    return EXIT.unauthenticated;
  }
  if (error instanceof VerixaApiError) {
    environment.stderr(`Request failed: ${error.message}\n`);
    return EXIT.failure;
  }
  if (error instanceof TypeError && "code" in error === false && error.message === "fetch failed") {
    environment.stderr("Could not reach the API. Check --api-url.\n");
    return EXIT.failure;
  }
  environment.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
  // parseArgs reports unknown flags with an ERR_PARSE_ARGS_* code.
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && code.startsWith("ERR_PARSE_ARGS") ? EXIT.usage : EXIT.failure;
}
