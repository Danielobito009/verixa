import { UserStatusChanged } from "@verixa/identity";
import { beforeEach, describe, expect, it } from "vitest";

import { Credential, type CredentialUserId } from "../../domain/entities/credential.js";
import { EmailVerificationToken } from "../../domain/entities/email-verification-token.js";
import { PasswordResetToken } from "../../domain/entities/password-reset-token.js";
import { PasswordChanged } from "../../domain/events/password-changed.js";
import { InMemoryCredentialRepository } from "../../infrastructure/testing/in-memory-credential-repository.js";
import { InMemoryCredentialsUnitOfWork } from "../../infrastructure/testing/in-memory-credentials-unit-of-work.js";
import {
  InMemoryEmailVerificationTokenRepository,
  InMemoryPasswordResetTokenRepository,
} from "../../infrastructure/testing/in-memory-verification-token-repositories.js";

import { HandleUserDeleted } from "./handle-user-deleted.js";

const USER_ID = "00000000-0000-4000-8000-000000000001";

function statusChanged(newStatus: "deleted" | "suspended"): UserStatusChanged {
  return new UserStatusChanged(USER_ID as never, "active", newStatus);
}

describe("HandleUserDeleted", () => {
  let credentials: InMemoryCredentialRepository;
  let verificationTokens: InMemoryEmailVerificationTokenRepository;
  let resetTokens: InMemoryPasswordResetTokenRepository;
  let handler: HandleUserDeleted;
  const userId = USER_ID as unknown as CredentialUserId;

  beforeEach(() => {
    credentials = new InMemoryCredentialRepository();
    verificationTokens = new InMemoryEmailVerificationTokenRepository();
    resetTokens = new InMemoryPasswordResetTokenRepository();
    handler = new HandleUserDeleted(
      new InMemoryCredentialsUnitOfWork({
        credentials,
        emailVerificationTokens: verificationTokens,
        passwordResetTokens: resetTokens,
      }),
    );
  });

  async function seed(): Promise<void> {
    await credentials.save(Credential.create({ userId, passwordHash: "$argon2id$v=19$hash" }));
    await verificationTokens.save(EmailVerificationToken.issue({ userId }).token);
    await resetTokens.save(PasswordResetToken.issue({ userId }).token);
  }

  it("ignores status changes other than deletion", async () => {
    await seed();

    await handler.handle(statusChanged("suspended"));

    expect((await credentials.findByUserId(userId))?.passwordHash).toBe("$argon2id$v=19$hash");
    expect(resetTokens.all().every((token) => token.consumedAt === undefined)).toBe(true);
  });

  it("does nothing for a deleted user with no password credential", async () => {
    await handler.handle(statusChanged("deleted"));

    expect(await credentials.findByUserId(userId)).toBeUndefined();
  });

  it("invalidates the credential and every outstanding token of a deleted user", async () => {
    await seed();

    await handler.handle(statusChanged("deleted"));

    const credential = await credentials.findByUserId(userId);
    expect(credential?.passwordHash).toBe("[DELETED]");
    expect(credential?.failedAttempts).toBe(0);
    expect(credential?.lockedUntil).toBeUndefined();
    const now = new Date();
    expect(verificationTokens.all().every((token) => token.consumedAt !== undefined)).toBe(true);
    expect(resetTokens.all().every((token) => !token.isUsableAt(now))).toBe(true);
  });
});

describe("PasswordChanged", () => {
  it("is raised against the user whose password changed", () => {
    const event = new PasswordChanged(USER_ID as unknown as CredentialUserId);

    expect(event.eventName).toBe("credentials.password.changed");
    expect(event.aggregateId).toBe(USER_ID);
  });
});
