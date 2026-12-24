import type { AuthorizationRepository } from "@verixa/authorization";
import { GetComplianceDashboard, type ErasureWorkflowUseCases } from "@verixa/compliance";
import { Result } from "@verixa/shared-kernel";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import { buildGovernance } from "../composition-root.js";
import type { Container } from "../composition-root.js";

import { registerContextRoutes } from "./register-routes.js";

function authorizationGranting(granted: readonly string[]): AuthorizationRepository {
  return {
    hasPermission: (_user: string, _org: string | null, key: string) =>
      Promise.resolve(granted.includes(key)),
  } as unknown as AuthorizationRepository;
}

function erasureWorkflow(): ErasureWorkflowUseCases {
  const request = {
    requestId: "erase_1",
    subjectId: "usr_1",
    status: "pending" as const,
    eligibility: { decision: "eligible" as const },
  };
  return {
    request: {
      execute: () => Promise.resolve(Result.ok(request)),
    },
    getRequest: {
      execute: () => Promise.resolve(Result.ok(request)),
    },
    eraseUserData: {
      execute: () =>
        Promise.resolve(Result.ok({ requestId: request.requestId, status: "completed" })),
    },
    overrideAndErase: {
      execute: () =>
        Promise.resolve(Result.ok({ requestId: request.requestId, status: "completed" })),
    },
  };
}

describe("registerContextRoutes governance wiring", () => {
  it("mounts the compliance dashboard only when its use case is supplied", async () => {
    const wired = {
      identity: {},
      audit: { recordEvent: { execute: () => Promise.resolve(undefined) } },
      authorization: authorizationGranting(["compliance:dashboard:read"]),
      complianceDashboard: new GetComplianceDashboard({}),
    } as unknown as Container;
    const unwired = { ...wired, complianceDashboard: undefined } as unknown as Container;

    const withDashboard = Fastify();
    registerContextRoutes(withDashboard, wired);
    await withDashboard.ready();
    const mounted = await withDashboard.inject({
      method: "GET",
      url: "/compliance/admin/dashboard/legal-holds",
      headers: { "x-user-id": "admin_1" },
    });
    expect(mounted.statusCode).toBe(200);
    expect(mounted.json<Record<string, unknown>>().legalHolds).toEqual({
      status: "unavailable",
      reason: "not-configured",
    });

    const withoutDashboard = Fastify();
    registerContextRoutes(withoutDashboard, unwired);
    await withoutDashboard.ready();
    const absent = await withoutDashboard.inject({
      method: "GET",
      url: "/compliance/admin/dashboard",
      headers: { "x-user-id": "admin_1" },
    });
    expect(absent.statusCode).toBe(404);
  });

  it("mounts erasure routes when the workflow is supplied", async () => {
    const container = {
      identity: {},
      audit: { recordEvent: { execute: () => Promise.resolve(undefined) } },
      authorization: authorizationGranting([]),
      erasure: erasureWorkflow(),
    } as unknown as Container;

    const app = Fastify();
    registerContextRoutes(app, container);
    await app.ready();

    const response = await app.inject({
      method: "GET",
      url: "/compliance/erasure/erase_1",
      headers: { "x-user-id": "usr_1" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<{ requestId: string }>().requestId).toBe("erase_1");
    await app.close();
  });

  it("mounts the compliance case routes under /admin when governance is wired", async () => {
    const authorization = authorizationGranting([
      "compliance-cases:read",
      "compliance-cases:write",
    ]);
    const container = {
      identity: {},
      audit: {},
      authorization,
      governance: buildGovernance(authorization),
    } as unknown as Container;

    const app = Fastify();
    registerContextRoutes(app, container);
    await app.ready();

    const created = await app.inject({
      method: "POST",
      url: "/admin/organizations/org_1/compliance-cases",
      headers: { "x-user-id": "usr_1" },
      payload: { workflowType: "data-subject-request", title: "Erase my data" },
    });
    expect(created.statusCode).toBe(201);

    const listed = await app.inject({
      method: "GET",
      url: "/admin/organizations/org_1/compliance-cases",
      headers: { "x-user-id": "usr_1" },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json<{ items: unknown[] }>().items).toHaveLength(1);

    // Approving needs a permission this user was not granted.
    const caseId = created.json<{ id: string }>().id;
    const approval = await app.inject({
      method: "POST",
      url: `/admin/organizations/org_1/compliance-cases/${caseId}/approvals`,
      headers: { "x-user-id": "usr_1" },
      payload: { role: "compliance-officer", decision: "approved" },
    });
    expect(approval.statusCode).toBe(403);
    await app.close();
  });

  it("registers no compliance routes when governance is not wired", async () => {
    const container = {
      identity: {},
      audit: {},
      authorization: {},
    } as unknown as Container;
    const app = Fastify();
    registerContextRoutes(app, container);
    await app.ready();

    const res = await app.inject({
      method: "GET",
      url: "/admin/organizations/org_1/compliance-cases",
      headers: { "x-user-id": "usr_1" },
    });
    expect(res.statusCode).toBe(404);

    const erasure = await app.inject({
      method: "GET",
      url: "/compliance/erasure/erase_1",
      headers: { "x-user-id": "usr_1" },
    });
    expect(erasure.statusCode).toBe(404);
    await app.close();
  });

  it("mounts /v1/authorization routes when authorizationRoutes is supplied", async () => {
    const container = {
      identity: {},
      audit: {},
      authorization: authorizationGranting([]),
      authorizationRoutes: {
        permissions: {
          hasPermission: (_user: string, _org: string | null, key: string) =>
            Promise.resolve(key === "roles:read"),
        },
        catalog: {
          listPermissions: () =>
            Promise.resolve([{ key: "roles:read", description: "View roles" }]),
        },
        assignPermissionToRole: { execute: () => Promise.reject(new Error("unused")) },
        revokePermissionFromRole: { execute: () => Promise.reject(new Error("unused")) },
        assignRoleToUser: { execute: () => Promise.reject(new Error("unused")) },
        revokeRoleFromUser: { execute: () => Promise.reject(new Error("unused")) },
        authorizeAction: { execute: () => Promise.reject(new Error("unused")) },
      },
    } as unknown as Container;

    const app = Fastify();
    // Stand-in for the authentication hook: the routes read only request.principal.
    app.addHook("onRequest", (request, _reply, done) => {
      if (request.headers["x-test-authenticated"] === "1") {
        (request as unknown as { principal: { userId: string; orgId: string } }).principal = {
          userId: "usr_1",
          orgId: "org_1",
        };
      }
      done();
    });
    registerContextRoutes(app, container);
    await app.ready();

    const okRes = await app.inject({
      method: "GET",
      url: "/v1/authorization/permissions",
      headers: { "x-test-authenticated": "1" },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json<{ items: Array<{ key: string }> }>().items[0]?.key).toBe("roles:read");

    // A client-supplied identity header is not authentication.
    const deniedRes = await app.inject({
      method: "GET",
      url: "/v1/authorization/permissions",
      headers: { "x-user-id": "usr_1", "x-organization-id": "org_1" },
    });
    expect(deniedRes.statusCode).toBe(401);
    expect(deniedRes.json<{ error: { code: string } }>().error.code).toBe("AUTHENTICATION_FAILED");

    await app.close();
  });
});
