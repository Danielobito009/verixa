import { InMemoryEventPublisher, Result, type DomainEvent } from "@verixa/shared-kernel";
import { describe, expect, it, vi } from "vitest";

import { InMemoryConsentRecordRepository } from "../../infrastructure/in-memory-consent-record-repository.js";
import type { ConsentDependentFeatureCheck } from "../ports/consent-dependent-feature-check.js";

import { QueryConsentHistory } from "./query-consent-history.js";
import { RecordConsent } from "./record-consent.js";
import { WithdrawConsent } from "./withdraw-consent.js";

function setup(check?: ConsentDependentFeatureCheck, onError?: (e: unknown) => void) {
  const repository = new InMemoryConsentRecordRepository();
  const publisher = new InMemoryEventPublisher();
  const events: DomainEvent[] = [];
  publisher.subscribe("compliance.consent.granted", (e) => void events.push(e));
  publisher.subscribe("compliance.consent.withdrawn", (e) => void events.push(e));
  return {
    repository,
    publisher,
    events,
    record: new RecordConsent(repository, publisher, check, onError),
    withdraw: new WithdrawConsent(repository, publisher, check, onError),
    query: new QueryConsentHistory(repository),
  };
}

const t = (minute: number) => new Date(Date.UTC(2026, 2, 1, 10, minute));

describe("RecordConsent", () => {
  it("appends a granted record and emits one event", async () => {
    const { record, repository, events } = setup();
    const result = await record.execute({
      subjectId: "u1",
      purpose: "marketing",
      policyVersion: "v1",
      now: t(0),
    });

    expect(Result.isOk(result)).toBe(true);
    expect((await repository.findLatest("u1", "marketing"))?.status).toBe("granted");
    expect(events.map((e) => e.eventName)).toEqual(["compliance.consent.granted"]);
  });

  it("returns a validation error and stores nothing for invalid input", async () => {
    const { record, repository, events } = setup();
    const result = await record.execute({
      policyVersion: "v1",
      subjectId: "u1",
      purpose: "Bad Purpose",
    });

    expect(Result.isErr(result)).toBe(true);
    expect(await repository.listForSubject("u1")).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it("rejects a grant that names no policy version", async () => {
    const { record, repository } = setup();
    const result = await record.execute({
      subjectId: "u1",
      purpose: "marketing",
      policyVersion: " ",
    });

    expect(Result.isErr(result)).toBe(true);
    expect(await repository.listForSubject("u1")).toHaveLength(0);
  });

  it("runs the dependent-feature check and reports affected features", async () => {
    const check = { check: vi.fn(() => Promise.resolve(["weekly-digest"])) };
    const { record } = setup(check);
    const result = await record.execute({
      policyVersion: "v1",
      subjectId: "u1",
      purpose: "marketing",
    });

    expect(Result.isOk(result) && result.value.dependentFeatures).toEqual(["weekly-digest"]);
    expect(check.check).toHaveBeenCalledWith({
      subjectId: "u1",
      purpose: "marketing",
      status: "granted",
    });
  });

  it("keeps the stored record when a subscriber or the feature check fails", async () => {
    const onError = vi.fn();
    const failing = { check: () => Promise.reject(new Error("check down")) };
    const { record, publisher, repository } = setup(failing, onError);
    publisher.subscribe("compliance.consent.granted", () => {
      throw new Error("subscriber down");
    });

    const result = await record.execute({
      policyVersion: "v1",
      subjectId: "u1",
      purpose: "marketing",
    });

    expect(Result.isOk(result)).toBe(true);
    expect(await repository.listForSubject("u1")).toHaveLength(1);
    expect(onError).toHaveBeenCalledTimes(2);
  });
});

describe("WithdrawConsent", () => {
  it("withdraws a previously granted purpose and emits a withdrawn event", async () => {
    const { record, withdraw, repository, events } = setup();
    await record.execute({ policyVersion: "v1", subjectId: "u1", purpose: "marketing", now: t(0) });
    const result = await withdraw.execute({ subjectId: "u1", purpose: "marketing", now: t(1) });

    expect(Result.isOk(result)).toBe(true);
    expect((await repository.findLatest("u1", "marketing"))?.status).toBe("withdrawn");
    expect(events.map((e) => e.eventName)).toEqual([
      "compliance.consent.granted",
      "compliance.consent.withdrawn",
    ]);
  });

  it("succeeds when nothing was ever granted", async () => {
    const { withdraw, repository } = setup();
    const result = await withdraw.execute({ subjectId: "u1", purpose: "marketing" });

    expect(Result.isOk(result)).toBe(true);
    expect((await repository.findLatest("u1", "marketing"))?.status).toBe("withdrawn");
  });

  it("is idempotent: repeating a withdrawal succeeds every time and keeps the state withdrawn", async () => {
    const { withdraw, repository, events } = setup();
    for (let i = 0; i < 3; i += 1) {
      const result = await withdraw.execute({ subjectId: "u1", purpose: "marketing", now: t(i) });
      expect(Result.isOk(result)).toBe(true);
    }

    expect((await repository.findLatest("u1", "marketing"))?.status).toBe("withdrawn");
    expect(await repository.listForSubject("u1", "marketing")).toHaveLength(3);
    expect(events).toHaveLength(3);
  });

  it("triggers the dependent-feature check with the withdrawn status", async () => {
    const check = { check: vi.fn(() => Promise.resolve(["weekly-digest"])) };
    const { withdraw } = setup(check);
    const result = await withdraw.execute({ subjectId: "u1", purpose: "marketing" });

    expect(Result.isOk(result) && result.value.dependentFeatures).toEqual(["weekly-digest"]);
    expect(check.check).toHaveBeenCalledWith(expect.objectContaining({ status: "withdrawn" }));
  });

  it("rejects invalid input without writing", async () => {
    const { withdraw, repository } = setup();
    const result = await withdraw.execute({ subjectId: "", purpose: "marketing" });

    expect(Result.isErr(result)).toBe(true);
    expect(await repository.listForSubject("")).toHaveLength(0);
  });
});

describe("QueryConsentHistory", () => {
  it("returns a time-ordered timeline per purpose with the current status", async () => {
    const { record, withdraw, query } = setup();
    // Appended out of chronological order to prove ordering comes from recordedAt.
    await withdraw.execute({ subjectId: "u1", purpose: "marketing", now: t(5) });
    await record.execute({ policyVersion: "v1", subjectId: "u1", purpose: "marketing", now: t(1) });
    await record.execute({ policyVersion: "v1", subjectId: "u1", purpose: "analytics", now: t(2) });
    await record.execute({ policyVersion: "v1", subjectId: "u2", purpose: "marketing", now: t(3) });

    const result = await query.execute({ subjectId: "u1" });
    if (!Result.isOk(result)) throw new Error("expected ok");

    expect(result.value.purposes.map((p) => p.purpose)).toEqual(["analytics", "marketing"]);
    const marketing = result.value.purposes[1]!;
    expect(marketing.entries.map((e) => e.status)).toEqual(["granted", "withdrawn"]);
    expect(marketing.currentStatus).toBe("withdrawn");
    expect(result.value.purposes[0]!.currentStatus).toBe("granted");
  });

  it("keeps append order for records with the same timestamp", async () => {
    const { record, withdraw, query } = setup();
    await record.execute({ policyVersion: "v1", subjectId: "u1", purpose: "marketing", now: t(1) });
    await withdraw.execute({ subjectId: "u1", purpose: "marketing", now: t(1) });

    const result = await query.execute({ subjectId: "u1", purpose: "marketing" });
    if (!Result.isOk(result)) throw new Error("expected ok");
    expect(result.value.purposes[0]!.entries.map((e) => e.status)).toEqual([
      "granted",
      "withdrawn",
    ]);
  });

  it("returns an empty timeline for an unknown subject and rejects a blank id", async () => {
    const { query } = setup();
    const empty = await query.execute({ subjectId: "nobody" });
    expect(Result.isOk(empty) && empty.value.purposes).toEqual([]);
    expect(Result.isErr(await query.execute({ subjectId: " " }))).toBe(true);
  });
});
