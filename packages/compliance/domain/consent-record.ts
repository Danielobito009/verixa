import {
  createId,
  Result,
  ValidationError,
  type DomainEvent,
  type Id,
} from "@verixa/shared-kernel";

export const CONSENT_STATUSES = ["granted", "withdrawn"] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

export type ConsentRecordId = Id<"ConsentRecord">;

/**
 * A purpose is a lowercase machine identifier such as `marketing_notifications`. It is a stable key
 * that consent is recorded and enforced against, so free-form text is rejected: two spellings of one
 * purpose would split a subject's history and let a withdrawal miss the grant it should cancel.
 */
const PURPOSE_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;

export const CONSENT_GRANTED_EVENT = "compliance.consent.granted";
export const CONSENT_WITHDRAWN_EVENT = "compliance.consent.withdrawn";

export interface ConsentRecordProps {
  readonly id: ConsentRecordId;
  readonly subjectId: string;
  readonly purpose: string;
  readonly status: ConsentStatus;
  readonly recordedAt: Date;
  /** Version of the consent text the subject saw. Always present on a grant. */
  readonly policyVersion?: string | undefined;
  /** Where the change came from, for example `preferences-page` or `api`. */
  readonly source?: string | undefined;
  /** Who made the change when it was not the subject (for example an administrator). */
  readonly actorId?: string | undefined;
}

export interface CreateConsentRecordInput {
  readonly subjectId: string;
  readonly purpose: string;
  readonly status: ConsentStatus;
  readonly recordedAt?: Date | undefined;
  readonly policyVersion?: string | undefined;
  readonly source?: string | undefined;
  readonly actorId?: string | undefined;
}

/**
 * One immutable entry in a subject's consent history for one purpose.
 *
 * Consent is an append-only log, not a mutable flag. The current state of a purpose is the latest
 * record, and every earlier record stays as evidence of what the subject agreed to and when. A
 * withdrawal is therefore a new `withdrawn` record rather than an edit of the grant.
 */
export class ConsentRecord {
  readonly id: ConsentRecordId;
  readonly subjectId: string;
  readonly purpose: string;
  readonly status: ConsentStatus;
  readonly recordedAt: Date;
  readonly policyVersion: string | undefined;
  readonly source: string | undefined;
  readonly actorId: string | undefined;

  private constructor(props: ConsentRecordProps) {
    this.id = props.id;
    this.subjectId = props.subjectId;
    this.purpose = props.purpose;
    this.status = props.status;
    this.recordedAt = props.recordedAt;
    this.policyVersion = props.policyVersion;
    this.source = props.source;
    this.actorId = props.actorId;
  }

  static create(input: CreateConsentRecordInput): Result<ConsentRecord, ValidationError> {
    const fieldErrors: Record<string, string[]> = {};

    const subjectId = input.subjectId.trim();
    if (subjectId.length === 0) {
      fieldErrors["subjectId"] = ["required"];
    }
    if (!PURPOSE_PATTERN.test(input.purpose)) {
      fieldErrors["purpose"] = [
        "must be a lowercase identifier of 1 to 64 characters (a-z, 0-9, '_', '.', '-')",
      ];
    }
    if (!CONSENT_STATUSES.includes(input.status)) {
      fieldErrors["status"] = ["must be granted or withdrawn"];
    }
    // A grant is only meaningful against the text the subject agreed to: without the version, a
    // later policy change would silently rewrite what the old consent covered. A withdrawal needs
    // no such reference and must never be blocked for lacking one.
    if (input.status === "granted" && normalizeOptional(input.policyVersion) === undefined) {
      fieldErrors["policyVersion"] = ["required when granting consent"];
    }
    const recordedAt = input.recordedAt ?? new Date();
    if (Number.isNaN(recordedAt.getTime())) {
      fieldErrors["recordedAt"] = ["must be a valid date"];
    }

    if (Object.keys(fieldErrors).length > 0) {
      return Result.err(new ValidationError("Invalid consent record.", fieldErrors));
    }

    return Result.ok(
      new ConsentRecord({
        id: createId<"ConsentRecord">(),
        subjectId,
        purpose: input.purpose,
        status: input.status,
        recordedAt,
        policyVersion: normalizeOptional(input.policyVersion),
        source: normalizeOptional(input.source),
        actorId: normalizeOptional(input.actorId),
      }),
    );
  }

  /** The domain event announcing this record, named for the state it moved the purpose into. */
  toEvent(): ConsentChangedEvent {
    return {
      eventName: this.status === "granted" ? CONSENT_GRANTED_EVENT : CONSENT_WITHDRAWN_EVENT,
      aggregateId: this.subjectId,
      occurredAt: this.recordedAt,
      recordId: this.id,
      subjectId: this.subjectId,
      purpose: this.purpose,
      status: this.status,
      policyVersion: this.policyVersion,
      source: this.source,
      actorId: this.actorId,
    };
  }
}

/** Published once per recorded change; audit and other subscribers listen for it. */
export interface ConsentChangedEvent extends DomainEvent {
  readonly eventName: typeof CONSENT_GRANTED_EVENT | typeof CONSENT_WITHDRAWN_EVENT;
  readonly recordId: string;
  readonly subjectId: string;
  readonly purpose: string;
  readonly status: ConsentStatus;
  readonly policyVersion: string | undefined;
  readonly source: string | undefined;
  readonly actorId: string | undefined;
}

function normalizeOptional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
}
