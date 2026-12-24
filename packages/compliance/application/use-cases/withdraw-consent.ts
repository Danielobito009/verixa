import { Result, type DomainEventPublisher, type ValidationError } from "@verixa/shared-kernel";

import { ConsentRecord } from "../../domain/consent-record.js";
import {
  NO_DEPENDENT_FEATURES,
  type ConsentDependentFeatureCheck,
} from "../ports/consent-dependent-feature-check.js";
import type { ConsentRecordRepository } from "../ports/consent-record-repository.js";

import { commitConsentChange, type ConsentChangeOutcome } from "./record-consent.js";

export interface WithdrawConsentCommand {
  readonly subjectId: string;
  readonly purpose: string;
  readonly source?: string | undefined;
  /** Set when someone other than the subject recorded the withdrawal. */
  readonly actorId?: string | undefined;
  readonly now?: Date | undefined;
}

export type WithdrawConsentError = ValidationError;

/**
 * Withdraws consent for one purpose by appending a `withdrawn` record.
 *
 * Withdrawal never inspects current state. A subject who never granted consent, or who already
 * withdrew it, still gets a success and a fresh record. The alternative, rejecting or silently
 * skipping a withdrawal that has nothing to withdraw, was rejected for two reasons: it hands a
 * user exercising a right a confusing error, and it needs a read before the write, which races
 * with a concurrent grant and could leave consent active after the user asked to remove it.
 * The cost is an extra history row on a repeated call, which is accurate: the request happened.
 */
export class WithdrawConsent {
  constructor(
    private readonly repository: ConsentRecordRepository,
    private readonly publisher: DomainEventPublisher,
    private readonly dependentFeatures: ConsentDependentFeatureCheck = NO_DEPENDENT_FEATURES,
    private readonly onError: (error: unknown) => void = () => undefined,
  ) {}

  async execute(
    command: WithdrawConsentCommand,
  ): Promise<Result<ConsentChangeOutcome, WithdrawConsentError>> {
    const recordResult = ConsentRecord.create({
      subjectId: command.subjectId,
      purpose: command.purpose,
      status: "withdrawn",
      recordedAt: command.now,
      source: command.source,
      actorId: command.actorId,
    });
    if (Result.isErr(recordResult)) {
      return recordResult;
    }

    return Result.ok(
      await commitConsentChange(recordResult.value, {
        repository: this.repository,
        publisher: this.publisher,
        dependentFeatures: this.dependentFeatures,
        onError: this.onError,
      }),
    );
  }
}
