import type { ConsentRecord } from "../../domain/consent-record.js";

/**
 * Append-only store of consent records. There is deliberately no update or delete: a change of
 * mind is a new record, so the history stays reconstructable.
 */
export interface ConsentRecordRepository {
  append(record: ConsentRecord): Promise<void>;

  /** The most recently recorded entry for a subject and purpose, if any. */
  findLatest(subjectId: string, purpose: string): Promise<ConsentRecord | undefined>;

  /**
   * Every record for a subject, oldest first, optionally limited to one purpose. Records with an
   * identical timestamp keep the order they were appended in.
   */
  listForSubject(subjectId: string, purpose?: string): Promise<readonly ConsentRecord[]>;
}
