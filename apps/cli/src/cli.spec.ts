import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { EXIT, run } from "./cli.js";
import { renderTable } from "./output.js";

/**
 * A seeded API stand-in that speaks the real wire protocol over a real
 * socket, so the SDK's HTTP client, the CLI and exit codes are exercised
 * together. Authorization is decided HERE, by the "server", from the caller's
 * x-user-id: the CLI under test has no way to grant itself anything, which is
 * what the permission-denied tests prove.
 *
 * The roles routes mirror packages/authorization/interface/admin-roles.routes.ts
 * (403 `{error:"Forbidden"}` without roles:read / roles:write). The users and
 * orgs routes are not served by the real API yet; they follow the same shape.
 */
const PERMISSIONS: Record<string, readonly string[]> = {
  admin: ["roles:read", "roles:write", "users:read", "users:write", "orgs:read", "orgs:write"],
  viewer: ["roles:read", "users:read", "orgs:read"],
  nobody: [],
};

interface Recorded {
  method: string;
  url: string;
  body: unknown;
  headers: IncomingMessage["headers"];
}

let server: Server;
let baseUrl: string;
let requests: Recorded[];
let users: Array<{ id: string; email: string; createdAt: string; disabled?: boolean }>;
let assignments: Array<{ id: string; userId: string; roleId: string; organizationId: string }>;
let orgs: Array<{ id: string; name: string; createdAt: string }>;

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text === "" ? undefined : JSON.parse(text);
}

beforeAll(async () => {
  server = createServer((request, response) => {
    void (async () => {
      const body = await readBody(request);
      const url = new URL(request.url ?? "/", "http://localhost");
      const method = request.method ?? "GET";
      requests.push({ method, url: request.url ?? "", body, headers: request.headers });
      const send = (status: number, payload?: unknown): void => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(payload === undefined ? "" : JSON.stringify(payload));
      };
      const caller = request.headers["x-user-id"];
      const granted = typeof caller === "string" ? PERMISSIONS[caller] : undefined;
      if (granted === undefined) return send(401, { error: "Unauthorized" });
      const need = (permission: string): boolean => {
        if (granted.includes(permission)) return true;
        send(403, { error: "Forbidden" });
        return false;
      };
      const path = url.pathname;

      if (method === "GET" && path === "/admin/roles") {
        if (!need("roles:read")) return;
        return send(200, [
          { id: "role-admin", name: "admin", description: "Everything", isSystemRole: true },
          { id: "role-viewer", name: "viewer", description: "Read only", isSystemRole: false },
        ]);
      }
      const userRoles = /^\/admin\/users\/([^/]+)\/roles$/.exec(path);
      if (userRoles !== null) {
        const userId = decodeURIComponent(userRoles[1] ?? "");
        if (method === "GET") {
          if (!need("roles:read")) return;
          return send(
            200,
            assignments.filter((a) => a.userId === userId),
          );
        }
        if (method === "POST") {
          if (!need("roles:write")) return;
          const input = body as { roleId: string; organizationId?: string };
          const assignment = {
            id: `asg-${String(assignments.length + 1)}`,
            userId,
            roleId: input.roleId,
            organizationId: input.organizationId ?? String(request.headers["x-organization-id"]),
          };
          assignments.push(assignment);
          return send(201, assignment);
        }
      }
      const revoke = /^\/admin\/user-role-assignments\/([^/]+)$/.exec(path);
      if (method === "DELETE" && revoke !== null) {
        if (!need("roles:write")) return;
        const id = decodeURIComponent(revoke[1] ?? "");
        const index = assignments.findIndex((a) => a.id === id);
        if (index === -1) return send(404, { error: "Assignment not found" });
        assignments.splice(index, 1);
        return send(204);
      }
      if (path === "/v1/identity/users") {
        if (method === "GET") {
          if (!need("users:read")) return;
          return send(200, { items: users, nextCursor: null, hasMore: false });
        }
        if (method === "POST") {
          if (!need("users:write")) return;
          const user = {
            id: `user-${String(users.length + 1)}`,
            email: (body as { email: string }).email,
            createdAt: "2026-01-01T00:00:00.000Z",
          };
          users.push(user);
          return send(201, user);
        }
      }
      const disable = /^\/v1\/identity\/users\/([^/]+)\/disable$/.exec(path);
      if (method === "POST" && disable !== null) {
        if (!need("users:write")) return;
        const user = users.find((u) => u.id === decodeURIComponent(disable[1] ?? ""));
        if (user === undefined) return send(404, { error: "User not found" });
        user.disabled = true;
        return send(200, user);
      }
      if (path === "/v1/identity/organizations") {
        if (method === "GET") {
          if (!need("orgs:read")) return;
          return send(200, { items: orgs, nextCursor: null, hasMore: false });
        }
        if (method === "POST") {
          if (!need("orgs:write")) return;
          const org = {
            id: `org-${String(orgs.length + 1)}`,
            name: (body as { name: string }).name,
            createdAt: "2026-01-01T00:00:00.000Z",
          };
          orgs.push(org);
          return send(201, org);
        }
      }
      send(404, { error: "Not found" });
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  requests = [];
  users = [{ id: "user-1", email: "ada@example.com", createdAt: "2026-01-01T00:00:00.000Z" }];
  assignments = [{ id: "asg-1", userId: "user-1", roleId: "role-viewer", organizationId: "org-1" }];
  orgs = [{ id: "org-1", name: "Acme", createdAt: "2026-01-01T00:00:00.000Z" }];
});

interface Result {
  code: number;
  out: string;
  err: string;
  prompts: string[];
}

async function cli(
  argv: string[],
  options: { as?: string; interactive?: boolean; answer?: string } = {},
): Promise<Result> {
  let out = "";
  let err = "";
  const prompts: string[] = [];
  const env: Record<string, string | undefined> = {
    VERIXA_API_URL: baseUrl,
    VERIXA_ORG_ID: "org-1",
  };
  if (options.as !== undefined) env["VERIXA_USER_ID"] = options.as;
  const code = await run(argv, {
    env,
    stdout: (text) => (out += text),
    stderr: (text) => (err += text),
    interactive: options.interactive ?? false,
    prompt: (question) => {
      prompts.push(question);
      return Promise.resolve(options.answer ?? "");
    },
  });
  return { code, out, err, prompts };
}

describe("verixa users", () => {
  it("lists users as a table and as JSON", async () => {
    const table = await cli(["users", "list"], { as: "viewer" });
    expect(table.code).toBe(EXIT.ok);
    expect(table.out).toContain("EMAIL");
    expect(table.out).toContain("ada@example.com");

    const json = await cli(["users", "list", "--output", "json"], { as: "viewer" });
    expect(JSON.parse(json.out)).toEqual([users[0]]);
  });

  it("creates a user through the SDK and sends the email in the request body", async () => {
    const result = await cli(["users", "create", "--email", "grace@example.com"], { as: "admin" });
    expect(result.code).toBe(EXIT.ok);
    expect(result.out).toContain("grace@example.com");
    expect(requests.at(-1)).toMatchObject({
      method: "POST",
      url: "/v1/identity/users",
      body: { email: "grace@example.com" },
    });
  });

  it("is denied by the server for a caller without users:write", async () => {
    const result = await cli(["users", "create", "--email", "x@example.com"], { as: "viewer" });
    expect(result.code).toBe(EXIT.forbidden);
    expect(result.err).toContain("Permission denied");
    expect(users).toHaveLength(1);
  });

  it("reports an unauthenticated caller", async () => {
    const result = await cli(["users", "list"]);
    expect(result.code).toBe(EXIT.unauthenticated);
  });

  it("refuses to disable without --confirm when not interactive, and sends nothing", async () => {
    const result = await cli(["users", "disable", "user-1"], { as: "admin" });
    expect(result.code).toBe(EXIT.usage);
    expect(result.err).toContain("--confirm");
    expect(requests).toHaveLength(0);
    expect(users[0]?.disabled).toBeUndefined();
  });

  it("disables with --confirm", async () => {
    const result = await cli(["users", "disable", "user-1", "--confirm"], { as: "admin" });
    expect(result.code).toBe(EXIT.ok);
    expect(users[0]?.disabled).toBe(true);
  });

  it("disables after an interactive yes, and aborts on anything else", async () => {
    const no = await cli(["users", "disable", "user-1"], {
      as: "admin",
      interactive: true,
      answer: "n",
    });
    expect(no.code).toBe(EXIT.usage);
    expect(no.prompts[0]).toContain("disable user user-1");
    expect(requests).toHaveLength(0);

    const yes = await cli(["users", "disable", "user-1"], {
      as: "admin",
      interactive: true,
      answer: "y",
    });
    expect(yes.code).toBe(EXIT.ok);
    expect(users[0]?.disabled).toBe(true);
  });

  it("surfaces the server's 403 even when --confirm is given (confirm is not authorization)", async () => {
    const result = await cli(["users", "disable", "user-1", "--confirm"], { as: "viewer" });
    expect(result.code).toBe(EXIT.forbidden);
    expect(users[0]?.disabled).toBeUndefined();
  });
});

describe("verixa roles", () => {
  it("lists roles and a user's assignments", async () => {
    const roles = await cli(["roles", "list", "--output", "json"], { as: "viewer" });
    expect(JSON.parse(roles.out)).toHaveLength(2);

    const mine = await cli(["roles", "list", "--user", "user-1"], { as: "viewer" });
    expect(mine.out).toContain("asg-1");
  });

  it("assigns a role", async () => {
    const result = await cli(["roles", "assign", "user-1", "--role", "role-admin"], {
      as: "admin",
    });
    expect(result.code).toBe(EXIT.ok);
    expect(assignments).toHaveLength(2);
    expect(requests.at(-1)?.body).toEqual({ roleId: "role-admin" });
    expect(requests.at(-1)?.headers["x-organization-id"]).toBe("org-1");
  });

  it("denies assign for a read-only caller", async () => {
    const result = await cli(["roles", "assign", "user-1", "--role", "role-admin"], {
      as: "viewer",
    });
    expect(result.code).toBe(EXIT.forbidden);
    expect(assignments).toHaveLength(1);
  });

  it("denies list for a caller with no permissions", async () => {
    const result = await cli(["roles", "list"], { as: "nobody" });
    expect(result.code).toBe(EXIT.forbidden);
  });

  it("requires confirmation to revoke, then revokes with --confirm", async () => {
    const refused = await cli(["roles", "revoke", "asg-1"], { as: "admin" });
    expect(refused.code).toBe(EXIT.usage);
    expect(assignments).toHaveLength(1);

    const done = await cli(["roles", "revoke", "asg-1", "--confirm"], { as: "admin" });
    expect(done.code).toBe(EXIT.ok);
    expect(assignments).toHaveLength(0);
  });

  it("denies revoke for a read-only caller and keeps the assignment", async () => {
    const result = await cli(["roles", "revoke", "asg-1", "--confirm"], { as: "viewer" });
    expect(result.code).toBe(EXIT.forbidden);
    expect(assignments).toHaveLength(1);
  });

  it("encodes path segments taken from operator input", async () => {
    await cli(["roles", "revoke", "../roles", "--confirm"], { as: "admin" });
    expect(requests.at(-1)?.url).toBe("/admin/user-role-assignments/..%2Froles");
  });
});

describe("verixa orgs", () => {
  it("lists and creates organizations", async () => {
    const created = await cli(["orgs", "create", "--name", "Globex"], { as: "admin" });
    expect(created.code).toBe(EXIT.ok);
    const listed = await cli(["orgs", "list", "--output", "json"], { as: "viewer" });
    expect((JSON.parse(listed.out) as Array<{ name: string }>).map((o) => o.name)).toEqual([
      "Acme",
      "Globex",
    ]);
  });

  it("denies create for a read-only caller", async () => {
    const result = await cli(["orgs", "create", "--name", "Globex"], { as: "viewer" });
    expect(result.code).toBe(EXIT.forbidden);
    expect(orgs).toHaveLength(1);
  });
});

describe("usage handling", () => {
  it("prints help with exit 0", async () => {
    const result = await cli(["--help"]);
    expect(result.code).toBe(EXIT.ok);
    expect(result.out).toContain("verixa users disable");
  });

  it.each([
    [["nope", "list"]],
    [["users", "create"]],
    [["users", "list", "--output", "xml"]],
    [["users", "list", "--limit", "0"]],
    [["users", "list", "--bogus"]],
  ])("rejects bad invocation %j with the usage exit code", async (argv) => {
    const result = await cli(argv, { as: "admin" });
    expect(result.code).toBe(EXIT.usage);
  });

  it("honours --limit on list commands", async () => {
    users.push({ id: "user-2", email: "b@example.com", createdAt: "2026-01-01T00:00:00.000Z" });
    const result = await cli(["users", "list", "--limit", "1", "--output", "json"], {
      as: "viewer",
    });
    expect(JSON.parse(result.out)).toHaveLength(1);
  });

  it.each(["not a url", "ftp://example.com"])("rejects API URL %j", async (url) => {
    const result = await cli(["users", "list", "--api-url", url], { as: "admin" });
    expect(result.code).toBe(EXIT.usage);
  });

  it("requires an API URL", async () => {
    const result = await run(["users", "list"], {
      env: {},
      stdout: () => undefined,
      stderr: () => undefined,
      interactive: false,
      prompt: () => Promise.resolve(""),
    });
    expect(result).toBe(EXIT.usage);
  });

  it("reports an unreachable API", async () => {
    let err = "";
    const code = await run(["users", "list"], {
      env: { VERIXA_API_URL: "http://127.0.0.1:1", VERIXA_USER_ID: "admin" },
      stdout: () => undefined,
      stderr: (text) => (err += text),
      interactive: false,
      prompt: () => Promise.resolve(""),
    });
    expect(code).toBe(EXIT.failure);
    expect(err.length).toBeGreaterThan(0);
  });
});

describe("renderTable", () => {
  it("strips control characters from server-supplied values", () => {
    const text = renderTable([{ name: "evil\u001b[31m" }], ["name"]);
    expect(text).not.toContain("\u001b");
  });

  it("says so when there are no rows", () => {
    expect(renderTable([], ["id"])).toBe("(no results)\n");
  });
});
