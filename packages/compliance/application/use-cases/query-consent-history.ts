import { Result, ValidationError } from "@verixa/shared-kernel";

import type { ConsentRecord, ConsentStatus } from "../../domain/consent-record.js";
import type { ConsentRecordRepository } from "../ports/consent-record-repository.js";

export interface QueryConsentHistoryCommand {
  readonly subjectId: string;
  /** Limit the timeline to one purpose. */
  readonly purpose?: string | undefined;
}

export interface ConsentTimelineEntry {
  readonly recordId: string;
  readonly status: ConsentStatus;
  readonly recordedAt: Date;
  readonly policyVersion: string | undefined;
  readonly source: string | undefined;
  readonly actorId: string | undefined;
}

export interface PurposeConsentTimeline {
  readonly purpose: string;
  /** The status of the newest entry: what is in force now. */
  readonly currentStatus: ConsentStatus;
  /** Oldest first. */
  readonly entries: readonly ConsentTimelineEntry[];
}

export interface ConsentHistory {
  readonly subjectId: string;
  /** Sorted by purpose so the same history always serializes the same way. */
  readonly purposes: readonly PurposeConsentTimeline[];
}

/**
 * Returns a subject's full consent timeline, grouped by purpose. Serves both the data subject
 * ("what did I agree to and when") and compliance review.
 *
 * Ordering is enforced here rather than trusted to the adapter: the timeline is evidence, and a
 * repository that returned rows in storage order would silently reorder it.
 */
export class QueryConsentHistory {
  constructor(private readonly repository: ConsentRecordRepository) {}

  async execute(
    command: QueryConsentHistoryCommand,
  ): Promise<Result<ConsentHistory, ValidationError>> {
    const subjectId = command.subjectId.trim();
    if (subjectId.length === 0) {
      return Result.err(
        new ValidationError("A data subject id is required.", { subjectId: ["required"] }),
      );
    }

    const records = await this.repository.listForSubject(subjectId, command.purpose);
    const byPurpose = new Map<string, ConsentRecord[]>();
    for (const record of records) {
      if (command.purpose !== undefined && record.purpose !== command.purpose) {
        continue;
      }
      const group = byPurpose.get(record.purpose) ?? [];
      group.push(record);
      byPurpose.set(record.purpose, group);
    }

    const purposes = [...byPurpose.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([purpose, group]) => {
        // Stable sort: records sharing a timestamp keep the repository's append order.
        const ordered = [...group].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
        const entries = ordered.map((record): ConsentTimelineEntry => ({
          recordId: record.id,
          status: record.status,
          recordedAt: record.recordedAt,
          policyVersion: record.policyVersion,
          source: record.source,
          actorId: record.actorId,
        }));
        return {
          purpose,
          currentStatus: entries[entries.length - 1]!.status,
          entries,
        };
      });

    return Result.ok({ subjectId, purposes });
  }
}
