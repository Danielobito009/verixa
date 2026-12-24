import { describe, expect, it } from "vitest";

import {
  DEFAULT_LOCAL_DATABASE_URL,
  DEFAULT_LOCAL_REDIS_URL,
  isPlaceholderSecret,
  loadSecrets,
  redactConfigForLogging,
  REDACTED_VALUE,
} from "./secrets.js";

import { ConfigError, loadConfig } from "./index.js";

const VALID_SECRET = "9xK2mP7qR4tV8wZ1bN5dF3hJ6lS0uY2c";

describe("isPlaceholderSecret", () => {
  it.each([
    "",
    "   ",
    "changeme",
    "Change-Me",
    "replace_me",
    "placeholder",
    "your-secret-here",
    "verixa-development-secret-key-at-least-32-chars-long",
    "<insert-secret-here>",
    "TODO: replace later",
    "CHANGE_ME_IN_PROD",
    "YOUR_API_KEY_HERE",
  ])("flags %j as a placeholder", (value) => {
    expect(isPlaceholderSecret(value)).toBe(true);
  });

  it("rejects repeated-character values only when rejectRepeatedChars is enabled", () => {
    expect(isPlaceholderSecret("a".repeat(32))).toBe(false);
    expect(isPlaceholderSecret("a".repeat(32), { rejectRepeatedChars: true })).toBe(true);
  });

  it("accepts a freshly generated high-entropy secret", () => {
    expect(isPlaceholderSecret(VALID_SECRET, { rejectRepeatedChars: true })).toBe(false);
  });
});

describe("loadSecrets", () => {
  it("fails fast when required secrets are missing", () => {
    expect(() => loadSecrets({})).toThrowError(ConfigError);

    try {
      loadSecrets({ NODE_ENV: "production" });
      expect.unreachable("loadSecrets should have thrown");
    } catch (error) {
      const message = (error as ConfigError).message;
      expect(message).toContain("SESSION_ACCESS_TOKEN_SECRET");
      expect(message).toContain("DATABASE_URL");
      expect(message).toContain("REDIS_URL");
    }
  });

  it("refuses placeholder values and never echoes the offending secret", () => {
    const placeholder = "verixa-development-secret-key-at-least-32-chars-long";

    try {
      loadSecrets({
        NODE_ENV: "production",
        SESSION_ACCESS_TOKEN_SECRET: placeholder,
        DATABASE_URL: "postgres://prod:real@db.internal:5432/verixa",
        REDIS_URL: "redis://redis.internal:6379",
      });
      expect.unreachable("loadSecrets should have thrown");
    } catch (error) {
      const message = (error as ConfigError).message;
      expect(message).toContain("SESSION_ACCESS_TOKEN_SECRET");
      expect(message).not.toContain(placeholder);
    }
  });

  it("rejects repeated-character secrets and local defaults in production", () => {
    try {
      loadSecrets({
        NODE_ENV: "production",
        SESSION_ACCESS_TOKEN_SECRET: "a".repeat(32),
        DATABASE_URL: DEFAULT_LOCAL_DATABASE_URL,
        REDIS_URL: DEFAULT_LOCAL_REDIS_URL,
      });
      expect.unreachable("loadSecrets should have thrown");
    } catch (error) {
      const message = (error as ConfigError).message;
      expect(message).toContain("SESSION_ACCESS_TOKEN_SECRET");
      expect(message).toContain("DATABASE_URL");
      expect(message).toContain("REDIS_URL");
    }
  });

  it("returns an immutable bundle for valid production secrets", () => {
    const secrets = loadSecrets({
      NODE_ENV: "production",
      SESSION_ACCESS_TOKEN_SECRET: VALID_SECRET,
      DATABASE_URL: "postgres://app:strong@db.internal:5432/verixa",
      REDIS_URL: "redis://redis.internal:6379",
    });

    expect(secrets.SESSION_ACCESS_TOKEN_SECRET).toBe(VALID_SECRET);
    expect(secrets.TOKEN_SIGNING_KEYS).toEqual([]);
    expect(Object.isFrozen(secrets)).toBe(true);
  });

  it("also rejects placeholder SESSION_ACCESS_TOKEN_SECRET in loadConfig", () => {
    expect(() =>
      loadConfig({
        SESSION_ACCESS_TOKEN_SECRET: "verixa-development-secret-key-at-least-32-chars-long",
      }),
    ).toThrowError(ConfigError);
  });
});

describe("redactConfigForLogging", () => {
  it("replaces secret-shaped config keys with [REDACTED] while preserving safe values", () => {
    const redacted = redactConfigForLogging({
      NODE_ENV: "production",
      PORT: 3000,
      SESSION_ACCESS_TOKEN_SECRET: VALID_SECRET,
      DATABASE_URL: "postgres://app:supersecret@db.internal:5432/verixa",
      REDIS_URL: "redis://:redispass@redis.internal:6379",
      TOKEN_SIGNING_KEYS: '[{"kid":"k1","privateKey":"PEM"}]',
      STELLAR_ANCHOR_SECRET_KEY: "SSECRETKEY",
      OTEL_EXPORTER_OTLP_HEADERS: { Authorization: "Bearer otel-token" },
    });

    expect(redacted["NODE_ENV"]).toBe("production");
    expect(redacted["PORT"]).toBe(3000);
    expect(redacted["SESSION_ACCESS_TOKEN_SECRET"]).toBe(REDACTED_VALUE);
    expect(redacted["DATABASE_URL"]).toBe(REDACTED_VALUE);
    expect(redacted["REDIS_URL"]).toBe(REDACTED_VALUE);
    expect(redacted["TOKEN_SIGNING_KEYS"]).toBe(REDACTED_VALUE);
    expect(redacted["STELLAR_ANCHOR_SECRET_KEY"]).toBe(REDACTED_VALUE);
    expect(redacted["OTEL_EXPORTER_OTLP_HEADERS"]).toBe(REDACTED_VALUE);
  });
});
