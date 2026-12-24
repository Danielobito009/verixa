import type { DomainEventPublisher } from "@verixa/shared-kernel";

import {
  CONSENT_GRANTED_EVENT,
  CONSENT_WITHDRAWN_EVENT,
  type ConsentChangedEvent,
} from "../../domain/consent-record.js";

export type ConsentAuditAction = "consent.granted" | "consent.withdrawn";

export interface ConsentAuditCommand {
  readonly action: ConsentAuditAction;
  readonly actorId?: string | undefined;
  readonly subjectId?: string | undefined;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly occurredAt?: Date | undefined;
}

/**
 * Structural match for `@verixa/audit`'s `RecordAuditEvent`. Declared here so the compliance
 * package emits hash-chained audit entries without depending on audit persistence, the same seam
 * `@verixa/rate-limiting` uses.
 */
export interface ConsentAuditRecorderPort {
  execute(command: ConsentAuditCommand): Promise<unknown>;
}

/**
 * Writes one audit entry for every consent grant and withdrawal.
 *
 * The audit entry carries identifiers and the consent text version, never the subject's personal
 * data, so the audit log can be retained under a different schedule than the data it describes.
 */
export class ConsentAuditSubscriber {
  constructor(private readonly recorder: ConsentAuditRecorderPort) {}

  register(publisher: DomainEventPublisher): void {
    publisher.subscribe<ConsentChangedEvent>(CONSENT_GRANTED_EVENT, (event) => this.handle(event));
    publisher.subscribe<ConsentChangedEvent>(CONSENT_WITHDRAWN_EVENT, (event) =>
      this.handle(event),
    );
  }

  async handle(event: ConsentChangedEvent): Promise<void> {
    await this.recorder.execute(mapConsentEventToAudit(event));
  }
}

export function mapConsentEventToAudit(event: ConsentChangedEvent): ConsentAuditCommand {
  const metadata: Record<string, string> = {
    purpose: event.purpose,
    recordId: event.recordId,
  };
  if (event.policyVersion !== undefined) {
    metadata["policyVersion"] = event.policyVersion;
  }
  if (event.source !== undefined) {
    metadata["source"] = event.source;
  }

  return {
    action: event.status === "granted" ? "consent.granted" : "consent.withdrawn",
    // Self-service changes are made by the subject; an administrator is named when they acted.
    actorId: event.actorId ?? event.subjectId,
    subjectId: event.subjectId,
    metadata,
    occurredAt: event.occurredAt,
  };
}
