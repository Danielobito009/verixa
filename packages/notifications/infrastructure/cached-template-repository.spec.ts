import { createHash } from "node:crypto";

import { formatCacheKey, InMemoryCachePort, Result, type CachePort } from "@verixa/shared-kernel";
import { describe, expect, it } from "vitest";

import { NotificationTemplate } from "../domain/entities/notification-template.js";

import { CachedNotificationTemplateRepository } from "./cached-template-repository.js";
import { InMemoryNotificationTemplateRepository } from "./in-memory-notification-template-repository.js";

function emailTemplate(bodyTemplate: string): NotificationTemplate {
  const result = NotificationTemplate.create({
    key: "credentials.password-reset.email",
    channel: "email",
    subjectTemplate: "Reset your password",
    bodyTemplate,
    requiredPayloadFields: ["resetLink"],
  });
  if (!Result.isOk(result)) throw result.error;
  return result.value;
}

function smsTemplate(): NotificationTemplate {
  const result = NotificationTemplate.create({
    key: "credentials.mfa-code.sms",
    channel: "sms",
    bodyTemplate: "Your code is {{code}}",
    requiredPayloadFields: ["code"],
  });
  if (!Result.isOk(result)) throw result.error;
  return result.value;
}

/** The cache keys the repository uses, so tests can plant entries in the cache directly. */
function templateCacheKey(key: string): string {
  const digest = createHash("sha256").update(key).digest("hex");
  return formatCacheKey("notifications", "template", `key-${digest}`);
}
const LIST_CACHE_KEY = formatCacheKey("notifications", "template", "all");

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

class CountingTemplateRepository extends InMemoryNotificationTemplateRepository {
  findByKeyCalls = 0;
  findAllCalls = 0;

  override findByKey(key: string) {
    this.findByKeyCalls += 1;
    return super.findByKey(key);
  }

  override findAll() {
    this.findAllCalls += 1;
    return super.findAll();
  }
}

describe("CachedNotificationTemplateRepository", () => {
  it("caches template lookups after the first load", async () => {
    const delegate = new CountingTemplateRepository();
    const template = emailTemplate("First body");
    await delegate.save(template);
    const cached = new CachedNotificationTemplateRepository(delegate, new InMemoryCachePort());

    await expect(cached.findByKey(template.key)).resolves.toEqual(template);
    await expect(cached.findByKey(template.key)).resolves.toEqual(template);
    await expect(cached.findAll()).resolves.toEqual([template]);
    await expect(cached.findAll()).resolves.toEqual([template]);

    expect(delegate.findByKeyCalls).toBe(1);
    expect(delegate.findAllCalls).toBe(1);
  });

  it("invalidates the specific template within the same update request", async () => {
    const delegate = new CountingTemplateRepository();
    const original = emailTemplate("Original body");
    await delegate.save(original);
    const cached = new CachedNotificationTemplateRepository(delegate, new InMemoryCachePort());
    await cached.findByKey(original.key);
    await cached.findAll();

    const updated = emailTemplate("Updated body");
    await cached.save(updated);

    const found = await cached.findByKey(original.key);
    expect(found?.bodyTemplate).toBe("Updated body");
    const listed = await cached.findAll();
    expect(listed[0]?.bodyTemplate).toBe("Updated body");
  });

  it("removes cached entries on delete and manual invalidation", async () => {
    const delegate = new CountingTemplateRepository();
    const template = emailTemplate("Body");
    await delegate.save(template);
    const cached = new CachedNotificationTemplateRepository(delegate, new InMemoryCachePort());
    await cached.findByKey(template.key);

    await cached.delete(template.key);
    await expect(cached.findByKey(template.key)).resolves.toBeUndefined();

    await delegate.save(template);
    await cached.findByKey(template.key);
    await cached.invalidate(template.key);
    await expect(cached.findByKey(template.key)).resolves.toEqual(template);
  });

  it("round-trips templates on channels without a subject line", async () => {
    const delegate = new CountingTemplateRepository();
    const template = smsTemplate();
    await delegate.save(template);
    const cached = new CachedNotificationTemplateRepository(delegate, new InMemoryCachePort());

    await cached.findByKey(template.key);
    await expect(cached.findByKey(template.key)).resolves.toEqual(template);
    await cached.findAll();
    await expect(cached.findAll()).resolves.toEqual([template]);
    expect(delegate.findByKeyCalls).toBe(1);
    expect(delegate.findAllCalls).toBe(1);
  });

  it("caches a missing template so repeated misses skip the delegate", async () => {
    const delegate = new CountingTemplateRepository();
    const cached = new CachedNotificationTemplateRepository(delegate, new InMemoryCachePort());

    await expect(cached.findByKey("missing.template")).resolves.toBeUndefined();
    await expect(cached.findByKey("missing.template")).resolves.toBeUndefined();

    expect(delegate.findByKeyCalls).toBe(1);
  });

  it.each([
    ["a non-object", "corrupt"],
    ["an entry with no found flag", { definition: {} }],
    ["a found entry with no definition", { found: true, definition: null }],
    ["a found entry with an invalid definition", { found: true, definition: { key: "" } }],
  ])("ignores %s in the cache and reloads from the delegate", async (_label, planted) => {
    const delegate = new CountingTemplateRepository();
    const template = emailTemplate("Body");
    await delegate.save(template);
    const cache = new InMemoryCachePort();
    await cache.set(templateCacheKey(template.key), planted, 60);
    const cached = new CachedNotificationTemplateRepository(delegate, cache);

    await expect(cached.findByKey(template.key)).resolves.toEqual(template);
    expect(delegate.findByKeyCalls).toBe(1);
  });

  it.each([
    ["a non-array", { not: "a list" }],
    ["a list holding a non-object", ["corrupt"]],
    ["a list holding an invalid definition", [{ key: "" }]],
  ])("ignores %s cached as the template list", async (_label, planted) => {
    const delegate = new CountingTemplateRepository();
    const template = emailTemplate("Body");
    await delegate.save(template);
    const cache = new InMemoryCachePort();
    await cache.set(LIST_CACHE_KEY, planted, 60);
    const cached = new CachedNotificationTemplateRepository(delegate, cache);

    await expect(cached.findAll()).resolves.toEqual([template]);
    expect(delegate.findAllCalls).toBe(1);
  });

  it("serves reads from the delegate and reports errors when the cache is down", async () => {
    const delegate = new CountingTemplateRepository();
    const template = emailTemplate("Body");
    await delegate.save(template);
    const errors: string[] = [];
    const cached = new CachedNotificationTemplateRepository(delegate, new FailingCachePort(), {
      onCacheError: (operation) => errors.push(operation),
    });

    await expect(cached.findByKey(template.key)).resolves.toEqual(template);
    await expect(cached.findAll()).resolves.toEqual([template]);

    expect(errors).toEqual(["get", "set", "get", "set"]);
  });

  it("fails writes and invalidation loudly when the cache cannot evict", async () => {
    const delegate = new CountingTemplateRepository();
    const errors: string[] = [];
    const cached = new CachedNotificationTemplateRepository(delegate, new FailingCachePort(), {
      onCacheError: (operation) => errors.push(operation),
    });

    await expect(cached.save(emailTemplate("Body"))).rejects.toThrow("cache del failed");
    await expect(cached.invalidateAll()).rejects.toThrow("cache invalidatePattern failed");

    expect(errors).toEqual(["invalidate", "invalidate"]);
  });

  it("evicts every cached template on invalidateAll", async () => {
    const delegate = new CountingTemplateRepository();
    const template = emailTemplate("Body");
    await delegate.save(template);
    const cached = new CachedNotificationTemplateRepository(delegate, new InMemoryCachePort());
    await cached.findByKey(template.key);
    await cached.findAll();

    await cached.invalidateAll();
    await cached.findByKey(template.key);
    await cached.findAll();

    expect(delegate.findByKeyCalls).toBe(2);
    expect(delegate.findAllCalls).toBe(2);
  });
});
