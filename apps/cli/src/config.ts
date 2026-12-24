import { UsageError } from "./output.js";

export interface CliConfig {
  readonly baseUrl: string;
  readonly token?: string | undefined;
  readonly userId?: string | undefined;
  readonly organizationId?: string | undefined;
}

/**
 * Connection settings come from flags first, then the environment. Nothing is
 * read from disk: a minimal configuration is all the admin commands need, and
 * persisted credentials belong to the CLI auth work (#378), not here.
 */
export function resolveConfig(
  flags: Readonly<Record<string, string | boolean | undefined>>,
  env: Readonly<Record<string, string | undefined>>,
): CliConfig {
  const flag = (name: string): string | undefined => {
    const value = flags[name];
    return typeof value === "string" ? value : undefined;
  };
  const baseUrl = flag("api-url") ?? env["VERIXA_API_URL"];
  if (baseUrl === undefined || baseUrl === "") {
    throw new UsageError("No API URL. Pass --api-url or set VERIXA_API_URL.");
  }
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new UsageError(`Invalid API URL "${baseUrl}".`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new UsageError("The API URL must use http or https.");
  }
  return {
    baseUrl,
    token: env["VERIXA_TOKEN"],
    userId: flag("user-id") ?? env["VERIXA_USER_ID"],
    organizationId: flag("org-id") ?? env["VERIXA_ORG_ID"],
  };
}

/**
 * The credential is sent exactly as the server expects it and nothing more.
 * The CLI makes no authorization decision of its own: whatever the server
 * answers (including 403) is what the operator sees.
 */
export function authHeaders(config: CliConfig): Record<string, string> {
  const headers: Record<string, string> = {};
  if (config.token !== undefined && config.token !== "") {
    headers["Authorization"] = `Bearer ${config.token}`;
  }
  // Interim principal headers used by the RBAC admin routes until the principal plugin lands.
  if (config.userId !== undefined) headers["x-user-id"] = config.userId;
  if (config.organizationId !== undefined) headers["x-organization-id"] = config.organizationId;
  return headers;
}
