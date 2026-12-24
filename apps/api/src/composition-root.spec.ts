import { beforeAll, describe, expect, it } from "vitest";

import { buildApp } from "./app.js";
import { buildContainer, sessionSecretFromEnvironment } from "./composition-root.js";

describe("Composition Root boot smoke test", () => {
  beforeAll(() => {
    process.env["SESSION_ACCESS_TOKEN_SECRET"] ??= "test-only-secret-value-at-least-32-chars";
  });

  it("resolves all domain contexts and use cases including MFA", async () => {
    const container = buildContainer();

    // Identity context
    expect(container.identity).toBeDefined();
    expect(container.identity.registerUser).toBeDefined();
    expect(container.identity.updateUserProfile).toBeDefined();

    // Credentials context
    expect(container.credentials).toBeDefined();
    expect(container.credentials.authenticateWithPassword).toBeDefined();
    expect(container.credentials.registerUserWithPassword).toBeDefined();

    // Audit context
    expect(container.audit).toBeDefined();
    expect(container.audit.recordEvent).toBeDefined();

    // MFA context
    expect(container.mfa).toBeDefined();
    expect(container.mfa.registerWebAuthnCredential).toBeDefined();
    expect(container.mfa.verifyWebAuthnAssertion).toBeDefined();

    // Rate limiter context
    expect(container.rateLimiter).toBeDefined();

    // Compliance metadata is validated when the container loads.
    expect(container.compliance.classificationRegistry).toBeDefined();
    // Readiness registry has the live dependency probes wired in
    expect(container.observability?.healthCheckRegistry.getRegisteredNames()).toEqual(
      expect.arrayContaining(["postgres", "redis"]),
    );

    await container.dispose();
  });
});

describe("compliance admin dashboard in the default container", () => {
  beforeAll(() => {
    process.env["SESSION_ACCESS_TOKEN_SECRET"] ??= "test-only-secret-value-at-least-32-chars";
  });

  it("is mounted, and refuses callers without the governance permission", async () => {
    const container = buildContainer();
    const app = buildApp({ container });
    await app.ready();

    try {
      // Nothing in the default container grants `compliance:dashboard:read`, so the route being
      // reachable (401/403 rather than 404) proves it is wired and gated before any source runs.
      const anonymous = await app.inject({ method: "GET", url: "/compliance/admin/dashboard" });
      expect(anonymous.statusCode).toBe(401);

      const unprivileged = await app.inject({
        method: "GET",
        url: "/compliance/admin/dashboard/legal-holds",
        headers: { "x-user-id": "usr_without_permission" },
      });
      expect(unprivileged.statusCode).toBe(403);
    } finally {
      await app.close();
      await container.dispose();
    }
  });
});

describe("sessionSecretFromEnvironment", () => {
  it("uses the configured secret", () => {
    expect(
      sessionSecretFromEnvironment({
        NODE_ENV: "production",
        SESSION_ACCESS_TOKEN_SECRET: "a-real-secret-of-more-than-32-characters",
      }),
    ).toBe("a-real-secret-of-more-than-32-characters");
  });

  it("falls back to the development secret outside production", () => {
    expect(sessionSecretFromEnvironment({ NODE_ENV: "development" })).toContain("development");
    expect(sessionSecretFromEnvironment({})).toContain("development");
  });

  it("refuses to start in production without a secret", () => {
    expect(() => sessionSecretFromEnvironment({ NODE_ENV: "production" })).toThrow(
      "SESSION_ACCESS_TOKEN_SECRET is required in production",
    );
    expect(() =>
      sessionSecretFromEnvironment({ NODE_ENV: "production", SESSION_ACCESS_TOKEN_SECRET: "" }),
    ).toThrow();
  });
});
