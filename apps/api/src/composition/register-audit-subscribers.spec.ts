import type {
  PermissionGrantedEvent,
  RecordAuditEvent,
  RoleAssignedEvent,
  SessionCreatedEvent,
  SessionRevokedEvent,
} from "@verixa/audit";
import { InMemoryEventPublisher } from "@verixa/shared-kernel";
import { describe, expect, it, vi } from "vitest";

import { registerAuditSubscribers } from "./register-audit-subscribers.js";

const occurredAt = new Date("2026-01-01T00:00:00.000Z");

describe("registerAuditSubscribers", () => {
  it("records an audit entry for every session and RBAC event it subscribes to", async () => {
    const execute = vi.fn(() => Promise.resolve(undefined));
    const publisher = new InMemoryEventPublisher();
    registerAuditSubscribers(publisher, { execute } as unknown as RecordAuditEvent);

    const base = { aggregateId: "usr_1", occurredAt, userId: "usr_1" };
    const created: SessionCreatedEvent = {
      ...base,
      eventName: "sessions.session.created",
      sessionId: "ses_1",
    };
    const revoked: SessionRevokedEvent = {
      ...base,
      eventName: "sessions.session.revoked",
      sessionId: "ses_1",
    };
    const assigned: RoleAssignedEvent = {
      ...base,
      eventName: "rbac.role.assigned",
      roleId: "role_1",
      roleName: "viewer",
      assignedBy: "usr_admin",
    };
    const granted: PermissionGrantedEvent = {
      ...base,
      eventName: "rbac.permission.granted",
      permission: "documents:read",
      grantedBy: "usr_admin",
    };
    for (const event of [created, revoked, assigned, granted]) {
      await publisher.publish(event);
    }

    // One audit write per event: a subscriber missing from the registry would leave a gap here.
    expect(execute).toHaveBeenCalledTimes(4);
  });
});
