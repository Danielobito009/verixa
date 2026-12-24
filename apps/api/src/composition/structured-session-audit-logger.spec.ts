import { describe, expect, it, vi } from "vitest";

import { StructuredSessionAuditLogger } from "./structured-session-audit-logger.js";

describe("StructuredSessionAuditLogger", () => {
  it("writes each session event to the structured log with its metadata", async () => {
    const info = vi.fn();
    const logger = new StructuredSessionAuditLogger({ info });

    await logger.record("session.revoked", "usr_1", { sessionId: "ses_1" });
    await logger.record("session.created", "usr_2");

    expect(info).toHaveBeenNthCalledWith(
      1,
      { "event.name": "session.revoked", "actor.id": "usr_1", metadata: { sessionId: "ses_1" } },
      "session audit",
    );
    expect(info).toHaveBeenNthCalledWith(
      2,
      { "event.name": "session.created", "actor.id": "usr_2", metadata: {} },
      "session audit",
    );
  });
});
