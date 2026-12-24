import type { ConsentRecordRepository } from "../application/ports/consent-record-repository.js";
import type { ConsentRecord } from "../domain/consent-record.js";

/**
 * In-process consent store. It backs unit tests and the default composition until the consent
 * persistence model lands. State is lost on restart, which is why production wiring must replace it.
 */
export class InMemoryConsentRecordRepository implements ConsentRecordRepository {
  private readonly records: ConsentRecord[] = [];

  append(record: ConsentRecord): Promise<void> {
    this.records.push(record);
    return Promise.resolve();
  }

  async findLatest(subjectId: string, purpose: string): Promise<ConsentRecord | undefined> {
    const history = await this.listForSubject(subjectId, purpose);
    return history[history.length - 1];
  }

  listForSubject(subjectId: string, purpose?: string): Promise<readonly ConsentRecord[]> {
    // Array.prototype.sort is stable, so equal timestamps keep their append order.
    const matching = this.records
      .filter(
        (record) =>
          record.subjectId === subjectId && (purpose === undefined || record.purpose === purpose),
      )
      .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
    return Promise.resolve(matching);
  }
}
