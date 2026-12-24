import { Result } from "@verixa/shared-kernel";
import { describe, expect, it } from "vitest";

import { ConsentRecord } from "./consent-record.js";

const at = new Date("2026-03-01T10:00:00.000Z");

describe("ConsentRecord", () => {
  it("creates a granted record and trims optional metadata", () => {
    const result = ConsentRecord.create({
      subjectId: " user-1 ",
      purpose: "marketing_notifications",
      status: "granted",
      recordedAt: at,
      policyVersion: " v2 ",
      source: "   ",
    });
    expect(Result.isOk(result)).toBe(true);
    if (!Result.isOk(result)) return;
    expect(result.value.subjectId).toBe("user-1");
    expect(result.value.policyVersion).toBe("v2");
    expect(result.value.source).toBeUndefined();
  });

  it.each(["", "Marketing", "has space", "1leading", "x".repeat(65)])(
    "rejects invalid purpose %j",
    (purpose) => {
      const result = ConsentRecord.create({
        subjectId: "u",
        purpose,
        status: "granted",
        policyVersion: "v1",
      });
      expect(Result.isErr(result)).toBe(true);
      if (Result.isErr(result)) {
        expect(result.error.fieldErrors["purpose"]).toBeDefined();
      }
    },
  );

  it("rejects a blank subject, an unknown status and an invalid date", () => {
    const result = ConsentRecord.create({
      subjectId: "  ",
      purpose: "analytics",
      status: "maybe" as never,
      recordedAt: new Date("nope"),
    });
    expect(Result.isErr(result)).toBe(true);
    if (Result.isErr(result)) {
      expect(Object.keys(result.error.fieldErrors).sort()).toEqual([
        "recordedAt",
        "status",
        "subjectId",
      ]);
    }
  });

  it("requires a policy version to grant but not to withdraw", () => {
    const missing = ConsentRecord.create({
      subjectId: "u",
      purpose: "analytics",
      status: "granted",
    });
    const blank = ConsentRecord.create({
      subjectId: "u",
      purpose: "analytics",
      status: "granted",
      policyVersion: "  ",
    });
    const withdrawn = ConsentRecord.create({
      subjectId: "u",
      purpose: "analytics",
      status: "withdrawn",
    });

    expect(Result.isErr(missing) && missing.error.fieldErrors["policyVersion"]).toBeDefined();
    expect(Result.isErr(blank)).toBe(true);
    expect(Result.isOk(withdrawn)).toBe(true);
  });

  it("names its event after the state it recorded", () => {
    const granted = ConsentRecord.create({
      subjectId: "u",
      purpose: "analytics",
      status: "granted",
      policyVersion: "v1",
      recordedAt: at,
    });
    const withdrawn = ConsentRecord.create({
      subjectId: "u",
      purpose: "analytics",
      status: "withdrawn",
      recordedAt: at,
    });
    if (!Result.isOk(granted) || !Result.isOk(withdrawn)) throw new Error("setup");
    expect(granted.value.toEvent().eventName).toBe("compliance.consent.granted");
    expect(withdrawn.value.toEvent().eventName).toBe("compliance.consent.withdrawn");
    expect(granted.value.toEvent().occurredAt).toBe(at);
  });
});
