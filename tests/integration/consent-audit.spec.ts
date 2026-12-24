import { InMemoryAuditLogRepository, RecordAuditEvent } from "@verixa/audit";
import {
  ConsentAuditSubscriber,
  InMemoryConsentRecordRepository,
  QueryConsentHistory,
  RecordConsent,
  WithdrawConsent,
} from "@verixa/compliance";
import { InMemoryEventPublisher, Result } from "@verixa/shared-kernel";
import { describe, expect, it } from "vitest";

/**
 * Wires the real consent use cases to the real hash-chained audit writer through the event
 * publisher, the same path the composition root builds. Unit specs prove the subscriber's mapping
 * against a fake recorder; this proves the mapped command is one the audit log actually accepts and
 * that the timeline query agrees with what was audited.
 */
function build() {
  const auditLog = new InMemoryAuditLogRepository();
  const recordAudit = new RecordAuditEvent(auditLog);
  const publisher = new InMemoryEventPublisher();
  new ConsentAuditSubscriber(recordAudit).register(publisher);
  const repository = new InMemoryConsentRecordRepository();
  return {
    auditLog,
    record: new RecordConsent(repository, publisher),
    withdraw: new WithdrawConsent(repository, publisher),
    query: new QueryConsentHistory(repository),
  };
}

const t = (minute: number) => new Date(Date.UTC(2026, 2, 1, 10, minute));

describe("consent audit integration", () => {
  it("writes one chained audit entry per grant and withdrawal", async () => {
    const { auditLog, record, withdraw } = build();

    await record.execute({ subjectId: "u1", purpose: "marketing", policyVersion: "v1", now: t(0) });
    await withdraw.execute({ subjectId: "u1", purpose: "marketing", now: t(1) });
    await withdraw.execute({ subjectId: "u1", purpose: "marketing", now: t(2) });

    const entries = auditLog.all();
    expect(entries.map((e) => e.action)).toEqual([
      "consent.granted",
      "consent.withdrawn",
      "consent.withdrawn",
    ]);
    expect(entries.every((e) => e.subjectId === "u1")).toBe(true);
    expect(entries[0]!.metadata).toMatchObject({ purpose: "marketing", policyVersion: "v1" });
    expect(entries[1]!.previousHash).toBe(entries[0]!.hash);
    expect(entries[2]!.previousHash).toBe(entries[1]!.hash);
  });

  it("writes no audit entry when the change is rejected", async () => {
    const { auditLog, record } = build();
    await record.execute({ policyVersion: "v1", subjectId: "u1", purpose: "Not A Purpose" });
    expect(auditLog.all()).toHaveLength(0);
  });

  it("returns a timeline whose order and statuses match the audit entries", async () => {
    const { auditLog, record, withdraw, query } = build();
    await record.execute({ policyVersion: "v1", subjectId: "u1", purpose: "marketing", now: t(0) });
    await record.execute({ policyVersion: "v1", subjectId: "u1", purpose: "analytics", now: t(1) });
    await withdraw.execute({ subjectId: "u1", purpose: "marketing", now: t(2) });

    const history = await query.execute({ subjectId: "u1" });
    if (!Result.isOk(history)) throw new Error("expected ok");
    const timeline = history.value.purposes.find((p) => p.purpose === "marketing")!;
    const audited = auditLog
      .all()
      .filter((e) => e.metadata["purpose"] === "marketing")
      .map((e) => e.action.replace("consent.", ""));

    expect(timeline.entries.map((e) => e.status)).toEqual(audited);
    expect(timeline.currentStatus).toBe("withdrawn");
  });
});
