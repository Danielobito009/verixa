import { DomainError, Result, ValidationError } from "@verixa/shared-kernel";

import type { ConsentRecordRepository } from "../ports/consent-record-repository.js";

export type ConsentDenialReason = "absent" | "withdrawn";

/** The subject has not consented to the purpose, or has withdrawn consent. */
export class ConsentRequiredError extends DomainError {
  readonly code = "CONSENT_REQUIRED";
  readonly httpStatusHint = 403;

  constructor(
    readonly purpose: string,
    readonly reason: ConsentDenialReason,
  ) {
    super(
      reason === "withdrawn"
        ? `Consent for "${purpose}" has been withdrawn.`
        : `Consent for "${purpose}" has not been given.`,
    );
  }
}

export interface ConsentCheck {
  readonly subjectId: string;
  readonly purpose: string;
}

export type ConsentGuardError = ConsentRequiredError | ValidationError;

/**
 * Decides whether a consent-dependent operation may run, from the subject's current consent state.
 *
 * Every check reads the latest record: there is no cache, so the staleness window is zero and a
 * withdrawal blocks the very next attempt. A cache would save one indexed lookup per gated call
 * and cost a window in which a withdrawn subject is still processed, which is the failure this
 * guard exists to prevent. If measurements ever justify a cache, it needs a documented TTL and
 * invalidation on withdrawal.
 *
 * Fail closed: absent consent denies, and a repository error propagates instead of allowing.
 */
export class ConsentGuard {
  constructor(private readonly repository: ConsentRecordRepository) {}

  async check(input: ConsentCheck): Promise<Result<void, ConsentGuardError>> {
    const subjectId = input.subjectId.trim();
    if (subjectId.length === 0 || input.purpose.trim().length === 0) {
      return Result.err(
        new ValidationError("A subject id and purpose are required.", {
          ...(subjectId.length === 0 ? { subjectId: ["required"] } : {}),
          ...(input.purpose.trim().length === 0 ? { purpose: ["required"] } : {}),
        }),
      );
    }

    const latest = await this.repository.findLatest(subjectId, input.purpose);
    if (latest === undefined) {
      return Result.err(new ConsentRequiredError(input.purpose, "absent"));
    }
    if (latest.status !== "granted") {
      return Result.err(new ConsentRequiredError(input.purpose, "withdrawn"));
    }
    return Result.ok(undefined);
  }

  /** Runs `operation` only if consent is in force, as a decorator around a use case call. */
  async run<T>(
    input: ConsentCheck,
    operation: () => Promise<T>,
  ): Promise<Result<T, ConsentGuardError>> {
    const decision = await this.check(input);
    if (Result.isErr(decision)) {
      return decision;
    }
    return Result.ok(await operation());
  }
}
