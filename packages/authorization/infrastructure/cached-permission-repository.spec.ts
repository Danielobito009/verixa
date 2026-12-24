import { formatCacheKey, InMemoryCachePort, type CachePort } from "@verixa/shared-kernel";
import { describe, expect, it } from "vitest";

import { Permission } from "../domain/value-objects/permission.js";

import { sha256Hex } from "./cache/authorization-cache-keys.js";
import { CachedPermissionRepository } from "./cached-permission-repository.js";
import { InMemoryPermissionRepository } from "./fakes/in-memory-permission-repository.js";

const LIST_KEY = formatCacheKey("authorization", "permission-catalog", "all");
const entryKey = (key: string) =>
  formatCacheKey("authorization", "permission-catalog", `key-${sha256Hex(key)}`);

/** Counts delegate reads so a test can tell a cache hit from a reload. */
function countingDelegate(inner: InMemoryPermissionRepository) {
  const calls = { findByKey: 0, findAll: 0 };
  return {
    calls,
    delegate: {
      save: (permission: Permission) => inner.save(permission),
      findByKey: (key: string) => {
        calls.findByKey += 1;
        return inner.findByKey(key);
      },
      findAll: () => {
        calls.findAll += 1;
        return inner.findAll();
      },
    },
  };
}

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

describe("CachedPermissionRepository", () => {
  it("caches permission catalog reads and invalidates on save", async () => {
    const inner = new InMemoryPermissionRepository();
    const cached = new CachedPermissionRepository(inner, new InMemoryCachePort());
    const permission = Permission.from("documents:read");
    await inner.save(permission);

    await expect(cached.findByKey("documents:read")).resolves.toEqual(permission);
    await expect(cached.findByKey("documents:read")).resolves.toEqual(permission);
    await expect(cached.findAll()).resolves.toEqual([permission]);

    const next = Permission.from("documents:write");
    await cached.save(next);

    await expect(cached.findByKey("documents:write")).resolves.toBe(next);
    await expect(cached.findAll()).resolves.toEqual([permission, next]);
  });

  it("serves repeated catalog reads without hitting the delegate again", async () => {
    const inner = new InMemoryPermissionRepository();
    await inner.save(Permission.from("documents:read"));
    let calls = 0;
    const delegate = {
      save: (permission: Permission) => inner.save(permission),
      findByKey: (key: string) => {
        calls += 1;
        return inner.findByKey(key);
      },
      findAll: () => inner.findAll(),
    };
    const cached = new CachedPermissionRepository(delegate, new InMemoryCachePort());

    await cached.findByKey("documents:read");
    await cached.findByKey("documents:read");

    expect(calls).toBe(1);
  });

  it("remembers a missing permission so repeated misses skip the delegate", async () => {
    const { calls, delegate } = countingDelegate(new InMemoryPermissionRepository());
    const cached = new CachedPermissionRepository(delegate, new InMemoryCachePort());

    await expect(cached.findByKey("documents:delete")).resolves.toBeUndefined();
    await expect(cached.findByKey("documents:delete")).resolves.toBeUndefined();

    expect(calls.findByKey).toBe(1);
  });

  it.each([
    ["a found entry without a string value", { found: true, value: 42 }],
    ["a found entry holding an invalid permission", { found: true, value: "not a permission" }],
    ["an entry with no found flag", { value: "documents:read" }],
  ])("reloads when the cache holds %s", async (_label, planted) => {
    const inner = new InMemoryPermissionRepository();
    await inner.save(Permission.from("documents:read"));
    const { calls, delegate } = countingDelegate(inner);
    const cache = new InMemoryCachePort();
    await cache.set(entryKey("documents:read"), planted, 60);
    const cached = new CachedPermissionRepository(delegate, cache);

    await expect(cached.findByKey("documents:read")).resolves.toEqual(
      Permission.from("documents:read"),
    );
    expect(calls.findByKey).toBe(1);
  });

  it.each([
    ["a non-array", "documents:read"],
    ["a list holding a non-string", [42]],
    ["a list holding an invalid permission", ["not a permission"]],
  ])("reloads the catalog when the cache holds %s", async (_label, planted) => {
    const inner = new InMemoryPermissionRepository();
    await inner.save(Permission.from("documents:read"));
    const { calls, delegate } = countingDelegate(inner);
    const cache = new InMemoryCachePort();
    await cache.set(LIST_KEY, planted, 60);
    const cached = new CachedPermissionRepository(delegate, cache);

    await expect(cached.findAll()).resolves.toEqual([Permission.from("documents:read")]);
    expect(calls.findAll).toBe(1);
  });

  it("serves reads from the delegate and reports errors when the cache is down", async () => {
    const inner = new InMemoryPermissionRepository();
    await inner.save(Permission.from("documents:read"));
    const errors: string[] = [];
    const cached = new CachedPermissionRepository(inner, new FailingCachePort(), {
      onCacheError: (operation) => errors.push(operation),
    });

    await expect(cached.findByKey("documents:read")).resolves.toEqual(
      Permission.from("documents:read"),
    );
    await expect(cached.findAll()).resolves.toHaveLength(1);
    await expect(cached.save(Permission.from("documents:write"))).rejects.toThrow(
      "cache del failed",
    );

    expect(errors).toEqual(["get", "set", "get", "set", "invalidate"]);
  });
});
