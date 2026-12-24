import { Result } from "@verixa/shared-kernel";
import { describe, expect, it, vi } from "vitest";

import { ConsentRecord } from "../../domain/consent-record.js";
import { InMemoryConsentRecordRepository } from "../../infrastructure/in-memory-consent-record-repository.js";

import { ConsentGuard, ConsentRequiredError } from "./consent-guard.js";

async function seed(
  repository: InMemoryConsentRecordRepository,
  status: "granted" | "withdrawn",
  minute: number,
) {
  const record = ConsentRecord.create({
    subjectId: "u1",
    purpose: "marketing",
    status,
    policyVersion: "v1",
    recordedAt: new Date(Date.UTC(2026, 2, 1, 10, minute)),
  });
  if (!Result.isOk(record)) throw new Error("setup");
  await repository.append(record.value);
}

describe("ConsentGuard", () => {
  it("denies when consent was never given", async () => {
    const guard = new ConsentGuard(new InMemoryConsentRecordRepository());
    const result = await guard.check({ subjectId: "u1", purpose: "marketing" });

    expect(Result.isErr(result)).toBe(true);
    if (Result.isErr(result)) {
      expect(result.error).toBeInstanceOf(ConsentRequiredError);
      expect((result.error as ConsentRequiredError).reason).toBe("absent");
    }
  });

  it("allows after grant and denies on the very next attempt after withdrawal", async () => {
    const repository = new InMemoryConsentRecordRepository();
    const guard = new ConsentGuard(repository);
    const input = { subjectId: "u1", purpose: "marketing" };

    await seed(repository, "granted", 0);
    expect(Result.isOk(await guard.check(input))).toBe(true);

    await seed(repository, "withdrawn", 1);
    const denied = await guard.check(input);
    expect(Result.isErr(denied)).toBe(true);
    if (Result.isErr(denied)) {
      expect((denied.error as ConsentRequiredError).reason).toBe("withdrawn");
      expect(denied.error.httpStatusHint).toBe(403);
    }
  });

  it("allows again after a re-grant", async () => {
    const repository = new InMemoryConsentRecordRepository();
    const guard = new ConsentGuard(repository);
    await seed(repository, "granted", 0);
    await seed(repository, "withdrawn", 1);
    await seed(repository, "granted", 2);

    expect(Result.isOk(await guard.check({ subjectId: "u1", purpose: "marketing" }))).toBe(true);
  });

  it("does not leak consent across purposes or subjects", async () => {
    const repository = new InMemoryConsentRecordRepository();
    const guard = new ConsentGuard(repository);
    await seed(repository, "granted", 0);

    expect(Result.isErr(await guard.check({ subjectId: "u1", purpose: "analytics" }))).toBe(true);
    expect(Result.isErr(await guard.check({ subjectId: "u2", purpose: "marketing" }))).toBe(true);
  });

  it("rejects blank input as a validation error", async () => {
    const guard = new ConsentGuard(new InMemoryConsentRecordRepository());
    const result = await guard.check({ subjectId: " ", purpose: "" });
    expect(Result.isErr(result) && result.error.code).toBe("VALIDATION_ERROR");
  });

  it("run executes the operation only when consent is in force", async () => {
    const repository = new InMemoryConsentRecordRepository();
    const guard = new ConsentGuard(repository);
    const operation = vi.fn(() => Promise.resolve("sent"));
    const input = { subjectId: "u1", purpose: "marketing" };

    expect(Result.isErr(await guard.run(input, operation))).toBe(true);
    expect(operation).not.toHaveBeenCalled();

    await seed(repository, "granted", 0);
    const allowed = await guard.run(input, operation);
    expect(Result.isOk(allowed) && allowed.value).toBe("sent");
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the repository errors", async () => {
    const repository = new InMemoryConsentRecordRepository();
    vi.spyOn(repository, "findLatest").mockRejectedValue(new Error("db down"));
    const operation = vi.fn();

    await expect(
      new ConsentGuard(repository).run({ subjectId: "u1", purpose: "marketing" }, operation),
    ).rejects.toThrow("db down");
    expect(operation).not.toHaveBeenCalled();
  });
});
