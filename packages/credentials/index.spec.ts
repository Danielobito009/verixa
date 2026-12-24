import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import * as credentials from "./index.js";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

describe("@verixa/credentials public API", () => {
  it("exports the intended application use cases and testing fakes", () => {
    expect(credentials.RegisterUserWithPassword).toBeTypeOf("function");
    expect(credentials.AuthenticateWithPassword).toBeTypeOf("function");
    expect(credentials.ChangePassword).toBeTypeOf("function");
    expect(credentials.RequestEmailVerification).toBeTypeOf("function");
    expect(credentials.ConfirmEmailVerification).toBeTypeOf("function");
    expect(credentials.RequestPasswordReset).toBeTypeOf("function");
    expect(credentials.ConfirmPasswordReset).toBeTypeOf("function");
    expect(credentials.HandleUserDeleted).toBeTypeOf("function");
    expect(credentials.InMemoryCredentialsUnitOfWork).toBeTypeOf("function");
    expect(credentials.Argon2PasswordHasher).toBeTypeOf("function");
  });

  it("does not expose uncurated domain internals", () => {
    // Runtime values, checked by name: `PasswordReusedError` is caught by
    // use cases and translated into a `ValidationError`, and password history
    // policy defaults are internal to the credentials domain.
    expect(credentials).not.toHaveProperty("PasswordReusedError");
    expect(credentials).not.toHaveProperty("DEFAULT_PASSWORD_HISTORY_POLICY");
  });
});

/**
 * Runs the repository's real ESLint configuration, so what is verified is the
 * rule contributors actually hit — not a copy of it that could drift. Same
 * shape as the boundary tests in `packages/audit/index.spec.ts` and
 * `packages/testing-kit/index.spec.ts`.
 *
 * Linted as the text of files that exist on disk, because the configuration is
 * type-aware and the TypeScript project service only knows files that belong
 * to a project.
 */
describe("deep-import boundary rule for @verixa/credentials", () => {
  const eslint = new ESLint({ cwd: repositoryRoot });

  async function boundaryViolations(code: string, filePath: string): Promise<string[]> {
    const [result] = await eslint.lintText(code, { filePath: `${repositoryRoot}${filePath}` });
    return (result?.messages ?? [])
      .filter((message) => message.ruleId === "no-restricted-imports")
      .map((message) => message.message);
  }

  it("rejects a deep import from another package", async () => {
    const violations = await boundaryViolations(
      'export { Credential } from "@verixa/credentials/domain/entities/credential.js";\n',
      "apps/api/src/composition-root.ts",
    );

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("`@verixa/credentials`");
  });

  it("allows importing from the package root", async () => {
    const violations = await boundaryViolations(
      'export { AuthenticateWithPassword } from "@verixa/credentials";\n',
      "apps/api/src/composition-root.ts",
    );

    expect(violations).toEqual([]);
  });

  it("does not apply inside the credentials package itself", async () => {
    const violations = await boundaryViolations(
      'export { PasswordReusedError } from "@verixa/credentials/domain/errors/password-reused-error.js";\n',
      "packages/credentials/index.ts",
    );

    expect(violations).toEqual([]);
  });
}, 120_000);
