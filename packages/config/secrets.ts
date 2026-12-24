import { ConfigError } from "./config-error.js";
import { loadSigningKeys, type SigningKeyConfig } from "./signing-keys.js";

/**
 * Exact values known to come from examples, tutorials, or local defaults.
 *
 * Compared case-insensitively after trimming. Keep this list focused on
 * strings someone is actually likely to copy into a deployment manifest or
 * `.env` file by mistake.
 */
export const KNOWN_PLACEHOLDER_VALUES: ReadonlySet<string> = new Set([
  "changeme",
  "change-me",
  "change_me",
  "change-this",
  "change_this",
  "replace-me",
  "replace_me",
  "placeholder",
  "your-secret-here",
  "your_secret_here",
  "your-secret-key",
  "your_secret_key",
  "dev-secret",
  "development-secret",
  "test-secret",
  "secret",
  "password",
  "default",
  "example",
  "supersecret",
  "my-secret",
  "verixa-development-secret-key-at-least-32-chars-long",
]);

const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /^<[^>]+>$/,
  /^(?:todo|tbd|fixme)(?:[-_:\s]|$)/i,
  /^(?:change[-_]?me|replace[-_]?me|insert[-_]?|your[-_]|example[-_])/i,
  /(?:[-_]placeholder|[-_]changeme|[-_]example)$/i,
];

/** Default local connection strings that must never be used in production. */
export const DEFAULT_LOCAL_DATABASE_URL = "postgres://verixa:verixa@localhost:5432/verixa";
export const DEFAULT_LOCAL_REDIS_URL = "redis://localhost:6379";

/**
 * Canonical list of secret-bearing configuration keys that must be censored
 * before any config snapshot or structured log line is emitted.
 */
export const SECRET_CONFIG_KEYS = [
  "SESSION_ACCESS_TOKEN_SECRET",
  "TOKEN_SIGNING_KEYS",
  "DATABASE_URL",
  "REDIS_URL",
  "STELLAR_ANCHOR_SECRET_KEY",
  "OTEL_EXPORTER_OTLP_HEADERS",
] as const;

export const REDACTED_VALUE = "[REDACTED]";

export interface PlaceholderCheckOptions {
  /**
   * When true, also rejects strings composed of a single repeated character
   * (for example `"a".repeat(32)` or `"0".repeat(32)`). Enabled automatically
   * when `NODE_ENV === "production"`.
   */
  readonly rejectRepeatedChars?: boolean;
}

/**
 * Reports whether `value` looks like an unfilled placeholder or known default
 * secret rather than a freshly generated secret.
 *
 * Checking length alone misses copied `.env.example` strings and development
 * fallbacks that happen to be >= 32 characters.
 */
export function isPlaceholderSecret(value: string, options: PlaceholderCheckOptions = {}): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return true;
  }

  if (KNOWN_PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) {
    return true;
  }

  for (const pattern of PLACEHOLDER_PATTERNS) {
    if (pattern.test(trimmed)) {
      return true;
    }
  }

  if (options.rejectRepeatedChars === true && trimmed.length > 1) {
    const first = trimmed[0];
    if (trimmed.split("").every((char) => char === first)) {
      return true;
    }
  }

  return false;
}

/**
 * Typed, validated secret bundle loaded once at startup.
 *
 * Separate from non-secret config so callers that only need `PORT` or
 * `LOG_LEVEL` never hold references to signing keys or database credentials.
 */
export interface ApplicationSecrets {
  readonly SESSION_ACCESS_TOKEN_SECRET: string;
  readonly DATABASE_URL: string;
  readonly REDIS_URL: string;
  readonly TOKEN_SIGNING_KEYS: readonly SigningKeyConfig[];
  readonly STELLAR_ANCHOR_SECRET_KEY?: string;
}

export interface LoadSecretsOptions {
  /**
   * Override production strictness checks (defaults to
   * `env.NODE_ENV === "production"`).
   */
  readonly production?: boolean;
}

function validateRequiredSecret(
  name: string,
  value: string | undefined,
  minLength: number,
  production: boolean,
  issues: string[],
): string | undefined {
  if (value === undefined || value.trim().length === 0) {
    issues.push(`  - ${name}: required secret is missing`);
    return undefined;
  }

  if (isPlaceholderSecret(value, { rejectRepeatedChars: production })) {
    // Deliberately name the variable without echoing its value: a misconfigured
    // secret may still be close to a real one or copied from another environment.
    issues.push(
      `  - ${name}: matches a known placeholder or low-entropy default — replace with a freshly generated secret`,
    );
    return undefined;
  }

  if (value.length < minLength) {
    issues.push(`  - ${name}: must be at least ${String(minLength)} characters`);
    return undefined;
  }

  return value;
}

/**
 * Validates and loads required application secrets at startup, failing fast
 * with a {@link ConfigError} listing every problem found — without ever
 * including secret values in the error message.
 *
 * In production (`NODE_ENV === "production"`), also refuses:
 * - repeated-character placeholder secrets (for example `"a".repeat(32)`)
 * - the local default `DATABASE_URL` and `REDIS_URL`
 */
export function loadSecrets(
  env: Record<string, string | undefined> = process.env,
  options: LoadSecretsOptions = {},
): Readonly<ApplicationSecrets> {
  const production = options.production ?? env["NODE_ENV"] === "production";
  const issues: string[] = [];

  const sessionSecret = validateRequiredSecret(
    "SESSION_ACCESS_TOKEN_SECRET",
    env["SESSION_ACCESS_TOKEN_SECRET"],
    32,
    production,
    issues,
  );

  let databaseUrl = env["DATABASE_URL"];
  if (databaseUrl === undefined || databaseUrl.trim().length === 0) {
    if (production) {
      issues.push("  - DATABASE_URL: required secret is missing in production");
    } else {
      databaseUrl = DEFAULT_LOCAL_DATABASE_URL;
    }
  } else if (production && databaseUrl.trim() === DEFAULT_LOCAL_DATABASE_URL) {
    issues.push(
      "  - DATABASE_URL: default local database credentials are not allowed in production",
    );
  }

  let redisUrl = env["REDIS_URL"];
  if (redisUrl === undefined || redisUrl.trim().length === 0) {
    if (production) {
      issues.push("  - REDIS_URL: required secret is missing in production");
    } else {
      redisUrl = DEFAULT_LOCAL_REDIS_URL;
    }
  } else if (production && redisUrl.trim() === DEFAULT_LOCAL_REDIS_URL) {
    issues.push("  - REDIS_URL: default local Redis URL is not allowed in production");
  }

  let signingKeys: readonly SigningKeyConfig[] = Object.freeze([]);
  try {
    signingKeys = loadSigningKeys(env);
  } catch (error) {
    issues.push(
      `  - TOKEN_SIGNING_KEYS: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const stellarSecret = env["STELLAR_ANCHOR_SECRET_KEY"];
  if (
    stellarSecret !== undefined &&
    stellarSecret.trim().length > 0 &&
    isPlaceholderSecret(stellarSecret, { rejectRepeatedChars: production })
  ) {
    issues.push(
      "  - STELLAR_ANCHOR_SECRET_KEY: matches a known placeholder — remove it or supply a real key",
    );
  }

  if (issues.length > 0) {
    throw new ConfigError(`Invalid secret configuration:\n${issues.join("\n")}`);
  }

  const bundle: ApplicationSecrets = {
    SESSION_ACCESS_TOKEN_SECRET: sessionSecret!,
    DATABASE_URL: databaseUrl!,
    REDIS_URL: redisUrl!,
    TOKEN_SIGNING_KEYS: signingKeys,
    ...(stellarSecret !== undefined && stellarSecret.trim().length > 0
      ? { STELLAR_ANCHOR_SECRET_KEY: stellarSecret }
      : {}),
  };

  return Object.freeze(bundle);
}

/**
 * Returns a shallow copy of a config object with all secret-bearing fields
 * replaced by `[REDACTED]`. Safe to pass to structured loggers when recording
 * startup diagnostics.
 */
export function redactConfigForLogging<T extends Record<string, unknown>>(
  config: T,
  extraSecretKeys: readonly string[] = [],
): Record<string, unknown> {
  const secretKeys = new Set<string>([...SECRET_CONFIG_KEYS, ...extraSecretKeys]);
  const redacted: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(config)) {
    if (secretKeys.has(key) && value !== undefined) {
      redacted[key] = REDACTED_VALUE;
    } else {
      redacted[key] = value;
    }
  }

  return redacted;
}
