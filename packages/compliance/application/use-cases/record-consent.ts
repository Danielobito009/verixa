import { Result, type DomainEventPublisher, type ValidationError } from "@verixa/shared-kernel";

import { ConsentRecord } from "../../domain/consent-record.js";
import {
  NO_DEPENDENT_FEATURES,
  type ConsentDependentFeatureCheck,
} from "../ports/consent-dependent-feature-check.js";
import type { ConsentRecordRepository } from "../ports/consent-record-repository.js";

export interface RecordConsentCommand {
  readonly subjectId: string;
  readonly purpose: string;
  /** Version of the consent text the subject agreed to. Required: see `ConsentRecord.create`. */
  readonly policyVersion: string;
  readonly source?: string | undefined;
  /** Set when someone other than the subject recorded the grant. */
  readonly actorId?: string | undefined;
  readonly now?: Date | undefined;
}

export interface ConsentChangeOutcome {
  readonly record: ConsentRecord;
  /** Active features that depend on the purpose and may need follow-up. */
  readonly dependentFeatures: readonly string[];
}

export type RecordConsentError = ValidationError;

/**
 * Grants consent for one purpose by appending a `granted` record. Orchestration only: the domain
 * validates the record, this use case persists it and announces it.
 *
 * Once the record is appended the change is authoritative. A failing event subscriber or dependent
 * feature check is reported through `onError` rather than failing the call, because the subject's
 * choice has already been stored and reporting an error would invite a retry of something that
 * succeeded.
 */
export class RecordConsent {
  constructor(
    private readonly repository: ConsentRecordRepository,
    private readonly publisher: DomainEventPublisher,
    private readonly dependentFeatures: ConsentDependentFeatureCheck = NO_DEPENDENT_FEATURES,
    private readonly onError: (error: unknown) => void = () => undefined,
  ) {}

  async execute(
    command: RecordConsentCommand,
  ): Promise<Result<ConsentChangeOutcome, RecordConsentError>> {
    const recordResult = ConsentRecord.create({
      subjectId: command.subjectId,
      purpose: command.purpose,
      status: "granted",
      recordedAt: command.now,
      policyVersion: command.policyVersion,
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

interface ConsentChangeCollaborators {
  readonly repository: ConsentRecordRepository;
  readonly publisher: DomainEventPublisher;
  readonly dependentFeatures: ConsentDependentFeatureCheck;
  readonly onError: (error: unknown) => void;
}

/** Shared by grant and withdrawal so the two cannot drift in ordering or failure handling. */
export async function commitConsentChange(
  record: ConsentRecord,
  collaborators: ConsentChangeCollaborators,
): Promise<ConsentChangeOutcome> {
  await collaborators.repository.append(record);

  try {
    await collaborators.publisher.publish(record.toEvent());
  } catch (error) {
    collaborators.onError(error);
  }

  let dependentFeatures: readonly string[] = [];
  try {
    dependentFeatures = await collaborators.dependentFeatures.check({
      subjectId: record.subjectId,
      purpose: record.purpose,
      status: record.status,
    });
  } catch (error) {
    collaborators.onError(error);
  }

  return { record, dependentFeatures };
}
