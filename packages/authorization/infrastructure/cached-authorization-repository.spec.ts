import { InMemoryCachePort, type CachePort } from "@verixa/shared-kernel";
import { describe, expect, it } from "vitest";

import type { AuthorizationRepository } from "../application/authorization-repository.js";
import type { RoleAssignment, RoleRecord } from "../domain/authorization.js";

import { canonicalJson } from "./cache/authorization-cache-keys.js";
import { CachedAuthorizationRepository } from "./cached-authorization-repository.js";

class ToggleAuthorizationRepository implements AuthorizationRepository {
  permitted = true;
  permissionCalls = 0;
  readonly roles: RoleRecord[] = [
    {
      id: "role_1",
      name: "viewer",
      description: "Read only",
      isSystemRole: false,
      permissions: [],
    },
  ];

  listRoles(): Promise<RoleRecord[]> {
    return Promise.resolve([...this.roles]);
  }

  getRole(id: string): Promise<RoleRecord | undefined> {
    return Promise.resolve(this.roles.find((role) => role.id === id));
  }

  createRole(input: Omit<RoleRecord, "id" | "permissions">): Promise<RoleRecord> {
    const role: RoleRecord = { ...input, id: `role_${this.roles.length + 1}`, permissions: [] };
    this.roles.push(role);
    return Promise.resolve(role);
  }

  updateRole(id: string, input: { name?: string; description?: string }): Promise<RoleRecord> {
    const role = this.roles.find((candidate) => candidate.id === id);
    if (role === undefined) return Promise.reject(new Error("not found"));
    const updated = { ...role, ...input };
    this.roles.splice(this.roles.indexOf(role), 1, updated);
    return Promise.resolve(updated);
  }

  deleteRole(id: string): Promise<void> {
    const index = this.roles.findIndex((role) => role.id === id);
    if (index !== -1) this.roles.splice(index, 1);
    return Promise.resolve();
  }

  listPermissions(): Promise<{ id: string; key: string; description: string }[]> {
    return Promise.resolve([{ id: "perm_1", key: "documents:read", description: "Read" }]);
  }

  grantPermission(roleId: string, key: string): Promise<RoleRecord> {
    const role = this.roles.find((candidate) => candidate.id === roleId);
    if (role === undefined) return Promise.reject(new Error("not found"));
    role.permissions = [...role.permissions, key];
    return Promise.resolve(role);
  }

  revokePermission(roleId: string, key: string): Promise<RoleRecord> {
    const role = this.roles.find((candidate) => candidate.id === roleId);
    if (role === undefined) return Promise.reject(new Error("not found"));
    role.permissions = role.permissions.filter((permission) => permission !== key);
    return Promise.resolve(role);
  }

  listAssignments(): Promise<RoleAssignment[]> {
    return Promise.resolve([]);
  }

  assignRole(input: Omit<RoleAssignment, "id" | "assignedAt">): Promise<RoleAssignment> {
    return Promise.resolve({ ...input, id: "assignment_1", assignedAt: new Date() });
  }

  revokeAssignment(): Promise<void> {
    return Promise.resolve();
  }

  hasPermission(): Promise<boolean> {
    this.permissionCalls += 1;
    return Promise.resolve(this.permitted);
  }
}

/** Records the keys and patterns a write evicts. */
class RecordingCachePort extends InMemoryCachePort {
  readonly deleted: string[] = [];
  readonly patterns: string[] = [];

  override del(key: string): Promise<void> {
    this.deleted.push(key);
    return super.del(key);
  }

  override invalidatePattern(pattern: string): Promise<number> {
    this.patterns.push(pattern);
    return super.invalidatePattern(pattern);
  }
}

/** A cache whose every operation fails, standing in for an unreachable Redis. */
class FailingCachePort implements CachePort {
  get(): Promise<never> {
    return Promise.reject(new Error("cache get failed"));
  }
  set(): Promise<never> {
    return Promise.reject(new Error("cache set failed"));
  }
  del(): Promise<never> {
    return Promise.reject(new Error("cache del failed"));
  }
  invalidatePattern(): Promise<never> {
    return Promise.reject(new Error("cache invalidatePattern failed"));
  }
}

const PERMISSION_PATTERN = "cache:authorization:permission:*";

describe("CachedAuthorizationRepository", () => {
  it("caches permission checks and invalidates them synchronously on assignment revocation", async () => {
    const delegate = new ToggleAuthorizationRepository();
    const cached = new CachedAuthorizationRepository(delegate, new InMemoryCachePort());

    await expect(cached.hasPermission("usr_1", "org_1", "roles:read")).resolves.toBe(true);
    await expect(cached.hasPermission("usr_1", "org_1", "roles:read")).resolves.toBe(true);
    expect(delegate.permissionCalls).toBe(1);

    delegate.permitted = false;
    await cached.revokeAssignment("assignment_1");

    await expect(cached.hasPermission("usr_1", "org_1", "roles:read")).resolves.toBe(false);
    expect(delegate.permissionCalls).toBe(2);
  });

  it("invalidates role and permission caches when a role permission changes", async () => {
    const delegate = new ToggleAuthorizationRepository();
    const cached = new CachedAuthorizationRepository(delegate, new InMemoryCachePort());

    await cached.getRole("role_1");
    await cached.listRoles();
    await cached.listPermissions();

    const updated = await cached.grantPermission("role_1", "documents:read");
    expect(updated.permissions).toEqual(["documents:read"]);

    const refreshed = await cached.getRole("role_1");
    expect(refreshed?.permissions).toEqual(["documents:read"]);
  });

  it("evicts the role list and permission decisions on every role write", async () => {
    const delegate = new ToggleAuthorizationRepository();
    const cache = new RecordingCachePort();
    const cached = new CachedAuthorizationRepository(delegate, cache);
    await cached.listRoles();

    const created = await cached.createRole({
      name: "editor",
      description: "Edit",
      isSystemRole: false,
    });
    expect((await cached.listRoles()).map((role) => role.name)).toEqual(["viewer", "editor"]);

    await cached.updateRole(created.id, { description: "Edit documents" });
    expect((await cached.getRole(created.id))?.description).toBe("Edit documents");

    await cached.grantPermission(created.id, "documents:write");
    await cached.revokePermission(created.id, "documents:write");
    expect((await cached.getRole(created.id))?.permissions).toEqual([]);

    await cached.deleteRole(created.id);
    await expect(cached.getRole(created.id)).resolves.toBeUndefined();
    expect((await cached.listRoles()).map((role) => role.name)).toEqual(["viewer"]);

    // createRole, updateRole, grant, revoke and deleteRole each clear every permission decision.
    expect(cache.patterns.filter((pattern) => pattern === PERMISSION_PATTERN)).toHaveLength(5);
  });

  it("clears permission decisions when a role is assigned, and reads assignments uncached", async () => {
    const delegate = new ToggleAuthorizationRepository();
    const cache = new RecordingCachePort();
    const cached = new CachedAuthorizationRepository(delegate, cache);

    const assignment = await cached.assignRole({
      userId: "usr_1",
      roleId: "role_1",
      organizationId: "org_1",
      assignedBy: null,
      expiresAt: null,
    });

    expect(assignment.id).toBe("assignment_1");
    expect(cache.patterns).toEqual([PERMISSION_PATTERN]);
    await expect(cached.listAssignments("usr_1", "org_1")).resolves.toEqual([]);
  });

  it("evicts cached role records and the permission catalog on invalidateReferenceData", async () => {
    const delegate = new ToggleAuthorizationRepository();
    const cache = new RecordingCachePort();
    const cached = new CachedAuthorizationRepository(delegate, cache);

    await cached.invalidateReferenceData();

    expect(cache.patterns).toEqual(["cache:authorization:role-record:*"]);
    expect(cache.deleted).toEqual(["cache:authorization:permission-record:all"]);
  });

  it("answers from the delegate and reports errors when the cache is down", async () => {
    const delegate = new ToggleAuthorizationRepository();
    const errors: string[] = [];
    const cached = new CachedAuthorizationRepository(delegate, new FailingCachePort(), {
      onCacheError: (operation) => errors.push(operation),
    });

    await expect(cached.hasPermission("usr_1", null, "roles:read")).resolves.toBe(true);
    await expect(cached.listPermissions()).resolves.toHaveLength(1);

    expect(errors).toEqual(["get", "set", "get", "set"]);
  });

  it("fails writes and invalidation when the cache cannot evict, so nothing stays stale", async () => {
    const delegate = new ToggleAuthorizationRepository();
    const errors: string[] = [];
    const cached = new CachedAuthorizationRepository(delegate, new FailingCachePort(), {
      onCacheError: (operation) => errors.push(operation),
    });

    await expect(
      cached.createRole({ name: "editor", description: "Edit", isSystemRole: false }),
    ).rejects.toThrow("cache del failed");
    await expect(cached.revokeAssignment("assignment_1")).rejects.toThrow(
      "cache invalidatePattern failed",
    );
    await expect(cached.invalidateReferenceData()).rejects.toThrow(
      "cache invalidatePattern failed",
    );

    expect(errors).toEqual(["invalidate", "invalidate", "invalidate"]);
  });
});

describe("canonicalJson", () => {
  it("serialises every value type deterministically, independent of key order", () => {
    const date = new Date("2026-01-02T03:04:05.000Z");

    expect(canonicalJson(undefined)).toBe("null");
    expect(canonicalJson(10n)).toBe('"10"');
    expect(canonicalJson(date)).toBe('"2026-01-02T03:04:05.000Z"');
    expect(canonicalJson([1, "a", null])).toBe('[1,"a",null]');
    expect(canonicalJson({ b: 1, a: { d: true, c: undefined } })).toBe('{"a":{"d":true},"b":1}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
    expect(canonicalJson(() => undefined)).toBe("null");
  });
});
