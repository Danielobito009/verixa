import { describe, expect, it } from "vitest";

import type { RequestOptions } from "../client.js";
import type { QueryParams } from "../filters.js";

import type { MutatingRequestClient } from "./admin.js";
import { OrganizationsResource } from "./organizations.js";
import { RolesResource } from "./roles.js";
import { UsersResource } from "./users.js";

interface Call {
  readonly method: string;
  readonly path: string;
  readonly query?: QueryParams | undefined;
  readonly body?: unknown;
}

function recorder(responses: unknown[] = []): { client: MutatingRequestClient; calls: Call[] } {
  const calls: Call[] = [];
  const next = <T>(): Promise<T> => Promise.resolve(responses.shift() as T);
  const client: MutatingRequestClient = {
    get: <T>(path: string, query?: QueryParams) => {
      calls.push({ method: "GET", path, query });
      return next<T>();
    },
    request: <T>(path: string, options: RequestOptions = {}) => {
      calls.push({ method: options.method ?? "GET", path, body: options.body });
      return next<T>();
    },
  };
  return { client, calls };
}

describe("UsersResource", () => {
  it("creates and disables users with encoded ids", async () => {
    const { client, calls } = recorder([{ id: "u1" }, { id: "a/b" }]);
    const users = new UsersResource(client);

    await users.create({ email: "a@example.com" });
    await users.disable("a/b");

    expect(calls).toEqual([
      { method: "POST", path: "/v1/identity/users", body: { email: "a@example.com" } },
      { method: "POST", path: "/v1/identity/users/a%2Fb/disable", body: undefined },
    ]);
  });

  it("pages through the collection", async () => {
    const { client, calls } = recorder([
      { items: [{ id: "1" }], nextCursor: "c", hasMore: true },
      { items: [{ id: "2" }], nextCursor: null, hasMore: false },
    ]);
    const seen: string[] = [];
    for await (const user of new UsersResource(client, { basePath: "/x" }).list({ limit: 1 })) {
      seen.push(user.id);
    }
    expect(seen).toEqual(["1", "2"]);
    expect(calls.map((call) => call.path)).toEqual(["/x", "/x"]);
  });
});

describe("RolesResource", () => {
  it("targets the RBAC admin routes", async () => {
    const { client, calls } = recorder([[], [], { id: "asg" }, undefined]);
    const roles = new RolesResource(client);

    await roles.list();
    await roles.listAssignments("u 1");
    await roles.assign("u 1", { roleId: "r1" });
    await roles.revoke("asg");

    expect(calls).toEqual([
      { method: "GET", path: "/admin/roles", query: undefined },
      { method: "GET", path: "/admin/users/u%201/roles", query: undefined },
      { method: "POST", path: "/admin/users/u%201/roles", body: { roleId: "r1" } },
      { method: "DELETE", path: "/admin/user-role-assignments/asg", body: undefined },
    ]);
  });
});

describe("OrganizationsResource", () => {
  it("creates and lists organizations", async () => {
    const { client, calls } = recorder([
      { id: "o1", name: "Acme" },
      { items: [{ id: "o1", name: "Acme" }], nextCursor: null, hasMore: false },
    ]);
    const orgs = new OrganizationsResource(client);

    await orgs.create({ name: "Acme" });
    const names: string[] = [];
    for await (const org of orgs.list()) names.push(org.name);

    expect(names).toEqual(["Acme"]);
    expect(calls[0]).toEqual({
      method: "POST",
      path: "/v1/identity/organizations",
      body: { name: "Acme" },
    });
  });
});
