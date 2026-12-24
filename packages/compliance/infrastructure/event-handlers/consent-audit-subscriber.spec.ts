import { InMemoryEventPublisher } from "@verixa/shared-kernel";
import { describe, expect, it, vi } from "vitest";

import { RecordConsent } from "../../application/use-cases/record-consent.js";
import { WithdrawConsent } from "../../application/use-cases/withdraw-consent.js";
import { InMemoryConsentRecordRepository } from "../in-memory-consent-record-repository.js";

import { ConsentAuditSubscriber, type ConsentAuditCommand } from "./consent-audit-subscriber.js";

describe("ConsentAuditSubscriber", () => {
  it("records one audit command per grant and withdrawal with the mapped fields", async () => {
    const commands: ConsentAuditCommand[] = [];
    const recorder = {
      execute: vi.fn((command: ConsentAuditCommand) => {
        commands.push(command);
        return Promise.resolve(undefined);
      }),
    };
    const publisher = new InMemoryEventPublisher();
    new ConsentAuditSubscriber(recorder).register(publisher);
    const repository = new InMemoryConsentRecordRepository();
    const at = new Date("2026-03-01T10:00:00.000Z");

    await new RecordConsent(repository, publisher).execute({
      subjectId: "u1",
      purpose: "marketing",
      policyVersion: "v3",
      source: "preferences",
      now: at,
    });
    await new WithdrawConsent(repository, publisher).execute({
      subjectId: "u1",
      purpose: "marketing",
      actorId: "admin-1",
      now: new Date(at.getTime() + 1000),
    });

    expect(commands).toHaveLength(2);
    expect(commands[0]).toMatchObject({
      action: "consent.granted",
      actorId: "u1",
      subjectId: "u1",
      occurredAt: at,
      metadata: { purpose: "marketing", policyVersion: "v3", source: "preferences" },
    });
    expect(commands[1]).toMatchObject({
      action: "consent.withdrawn",
      actorId: "admin-1",
      subjectId: "u1",
    });
    expect(commands[1]!.metadata).not.toHaveProperty("policyVersion");
  });
});
