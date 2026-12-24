import { GetComplianceDashboard, type ComplianceDashboardSources } from "@verixa/compliance";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Container } from "../../composition-root.js";
import { handleApiError } from "../../http/error-response.js";
import { registerRateLimit } from "../../plugins/rate-limit.js";

import {
  COMPLIANCE_DASHBOARD_PERMISSION,
  registerComplianceAdminDashboardRoutes,
} from "./admin-dashboard.js";

const requestedAt = new Date("2026-06-01T08:00:00.000Z");

function makeSources() {
  const erasureList = vi.fn<ComplianceDashboardSources["erasureRequests"]["listOpen"]>(() =>
    Promise.resolve({
      items: [
        {
          requestId: "era-1",
          decision: "deferred" as const,
          deferredUntil: new Date("2026-07-01T00:00:00.000Z"),
          requestedAt,
          // A row-shaped adapter result: the dashboard must not echo this.
          subjectId: "user-secret",
        } as never,
      ],
      total: 12,
    }),
  );
  const exportList = vi.fn<ComplianceDashboardSources["exportRequests"]["listOpen"]>(() =>
    Promise.resolve({
      items: [{ requestId: "exp-1", status: "processing" as const, requestedAt }],
      total: 1,
    }),
  );
  const holdList = vi.fn<ComplianceDashboardSources["legalHolds"]["listActive"]>(() =>
    Promise.resolve({
      items: [{ holdId: "hold-1", scope: "subject" as const, placedAt: requestedAt }],
      total: 1,
    }),
  );
  const runList = vi.fn<ComplianceDashboardSources["retentionRuns"]["listRecent"]>(() =>
    Promise.resolve([
      {
        ranAt: requestedAt,
        policiesEvaluated: 2,
        applied: 3,
        alreadyApplied: 0,
        skipped: 1,
        requeued: 2,
        refused: 0,
        failed: 0,
      },
    ]),
  );
  const trend = vi.fn<ComplianceDashboardSources["consentWithdrawals"]["withdrawalTrend"]>(() =>
    Promise.resolve([{ day: "2026-06-29", purpose: "marketing", withdrawals: 4 }]),
  );
  const sources: ComplianceDashboardSources = {
    erasureRequests: { listOpen: erasureList },
    exportRequests: { listOpen: exportList },
    legalHolds: { listActive: holdList },
    retentionRuns: { listRecent: runList },
    consentWithdrawals: { withdrawalTrend: trend },
  };
  return { sources, erasureList, exportList, holdList, runList, trend };
}

async function makeApp(
  options: {
    readonly permitted?: readonly string[];
    readonly sources?: Partial<ComplianceDashboardSources>;
  } = {},
) {
  const built = makeSources();
  const permitted = options.permitted ?? [COMPLIANCE_DASHBOARD_PERMISSION];
  const hasPermission = vi.fn((_user: string, _org: string | null, key: string) =>
    Promise.resolve(permitted.includes(key)),
  );
  const container = {
    complianceDashboard: new GetComplianceDashboard(options.sources ?? built.sources),
    authorization: { hasPermission },
  } as unknown as Container;

  const app: FastifyInstance = Fastify({ logger: false });
  app.setErrorHandler(handleApiError);
  app.register((scope) => registerComplianceAdminDashboardRoutes(scope, container), {
    prefix: "/v1/compliance/admin/dashboard",
  });
  await app.ready();
  return { app, hasPermission, ...built };
}

const admin = { "x-user-id": "admin-1" };
const base = "/v1/compliance/admin/dashboard";

describe("compliance admin dashboard routes", () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  describe("permission gating", () => {
    it("rejects a request without an authenticated user and queries no source", async () => {
      const built = await makeApp();
      app = built.app;

      const response = await app.inject({ method: "GET", url: base });

      expect(response.statusCode).toBe(401);
      expect(built.hasPermission).not.toHaveBeenCalled();
      expect(built.erasureList).not.toHaveBeenCalled();
    });

    it("rejects a user without the governance permission and queries no source", async () => {
      const built = await makeApp({ permitted: [] });
      app = built.app;

      for (const path of [
        "",
        "/export-requests",
        "/erasure-requests",
        "/legal-holds",
        "/retention-runs",
        "/consent-withdrawals",
      ]) {
        const response = await app.inject({ method: "GET", url: `${base}${path}`, headers: admin });
        expect(response.statusCode, path).toBe(403);
      }

      expect(built.erasureList).not.toHaveBeenCalled();
      expect(built.exportList).not.toHaveBeenCalled();
      expect(built.holdList).not.toHaveBeenCalled();
      expect(built.runList).not.toHaveBeenCalled();
      expect(built.trend).not.toHaveBeenCalled();
    });

    it("does not accept an unrelated compliance permission", async () => {
      const built = await makeApp({ permitted: ["compliance:erasure:override"] });
      app = built.app;

      const response = await app.inject({ method: "GET", url: base, headers: admin });

      expect(response.statusCode).toBe(403);
    });

    it("checks the dashboard permission against the acting user", async () => {
      const built = await makeApp();
      app = built.app;

      await app.inject({ method: "GET", url: base, headers: admin });

      expect(built.hasPermission).toHaveBeenCalledWith(
        "admin-1",
        null,
        COMPLIANCE_DASHBOARD_PERMISSION,
      );
    });
  });

  describe("panel data", () => {
    it("serves the full dashboard with each panel matching its source", async () => {
      const built = await makeApp();
      app = built.app;

      const response = await app.inject({ method: "GET", url: base, headers: admin });
      const body = response.json<Record<string, unknown>>();

      expect(response.statusCode).toBe(200);
      expect(body.exportRequests).toEqual({
        status: "ok",
        data: {
          total: 1,
          items: [
            { requestId: "exp-1", status: "processing", requestedAt: requestedAt.toISOString() },
          ],
        },
      });
      expect(body.erasureRequests).toMatchObject({ status: "ok", data: { total: 12 } });
      expect(body.erasureRequests).toMatchObject({
        data: {
          items: [
            {
              requestId: "era-1",
              decision: "deferred",
              deferredUntil: "2026-07-01T00:00:00.000Z",
              requestedAt: requestedAt.toISOString(),
            },
          ],
        },
      });
      expect(body.legalHolds).toMatchObject({
        data: {
          items: [{ holdId: "hold-1", scope: "subject", placedAt: requestedAt.toISOString() }],
        },
      });
      expect(body.retentionRuns).toMatchObject({
        data: [
          {
            ranAt: requestedAt.toISOString(),
            policiesEvaluated: 2,
            applied: 3,
            alreadyApplied: 0,
            skipped: 1,
            requeued: 2,
            refused: 0,
            failed: 0,
          },
        ],
      });
      expect(body.consentWithdrawals).toMatchObject({
        data: [{ day: "2026-06-29", purpose: "marketing", withdrawals: 4 }],
      });
    });

    it.each([
      ["/export-requests", "exportRequests"],
      ["/erasure-requests", "erasureRequests"],
      ["/legal-holds", "legalHolds"],
      ["/retention-runs", "retentionRuns"],
      ["/consent-withdrawals", "consentWithdrawals"],
    ])("serves %s as a single panel", async (path, panel) => {
      const built = await makeApp();
      app = built.app;

      const response = await app.inject({ method: "GET", url: `${base}${path}`, headers: admin });

      expect(response.statusCode).toBe(200);
      expect(Object.keys(response.json()).sort()).toEqual(["generatedAt", panel].sort());
    });

    it("only queries the source behind the requested panel", async () => {
      const built = await makeApp();
      app = built.app;

      await app.inject({ method: "GET", url: `${base}/legal-holds`, headers: admin });

      expect(built.holdList).toHaveBeenCalledOnce();
      expect(built.erasureList).not.toHaveBeenCalled();
      expect(built.exportList).not.toHaveBeenCalled();
      expect(built.runList).not.toHaveBeenCalled();
      expect(built.trend).not.toHaveBeenCalled();
    });

    it("exposes no subject identifiers or raw record contents in list views", async () => {
      const built = await makeApp();
      app = built.app;

      const response = await app.inject({ method: "GET", url: base, headers: admin });

      expect(response.body).not.toContain("user-secret");
      expect(response.body).not.toContain("subjectId");
    });

    it("passes limit and trendDays through to the sources", async () => {
      const built = await makeApp();
      app = built.app;

      await app.inject({ method: "GET", url: `${base}?limit=5&trendDays=7`, headers: admin });

      expect(built.erasureList).toHaveBeenCalledWith({ limit: 5 });
      const [window] = built.trend.mock.calls[0] ?? [];
      expect(((window?.until.getTime() ?? 0) - (window?.since.getTime() ?? 0)) / 86_400_000).toBe(
        7,
      );
    });

    it("reports an unwired panel as unavailable instead of empty", async () => {
      const { sources } = makeSources();
      const built = await makeApp({
        sources: {
          exportRequests: sources.exportRequests,
          erasureRequests: sources.erasureRequests,
          retentionRuns: sources.retentionRuns,
          consentWithdrawals: sources.consentWithdrawals,
        },
      });
      app = built.app;

      const response = await app.inject({ method: "GET", url: base, headers: admin });

      expect(response.statusCode).toBe(200);
      expect(response.json<Record<string, unknown>>().legalHolds).toEqual({
        status: "unavailable",
        reason: "not-configured",
      });
    });
  });

  describe("input validation", () => {
    it.each(["limit=0", "limit=101", "limit=abc", "trendDays=0", "trendDays=91"])(
      "rejects ?%s",
      async (queryString) => {
        const built = await makeApp();
        app = built.app;

        const response = await app.inject({
          method: "GET",
          url: `${base}?${queryString}`,
          headers: admin,
        });

        expect(response.statusCode).toBe(400);
        expect(built.erasureList).not.toHaveBeenCalled();
      },
    );
  });

  it("rate limits each caller below the global default", async () => {
    const built = makeSources();
    const container = {
      complianceDashboard: new GetComplianceDashboard(built.sources),
      authorization: { hasPermission: () => Promise.resolve(true) },
    } as unknown as Container;
    const limited = Fastify({ logger: false });
    limited.setErrorHandler(handleApiError);
    registerRateLimit(limited, { defaultMax: 1000 });
    limited.register((scope) => registerComplianceAdminDashboardRoutes(scope, container), {
      prefix: base,
    });
    await limited.ready();
    app = limited;

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 31; attempt += 1) {
      const response = await limited.inject({ method: "GET", url: base, headers: admin });
      statuses.push(response.statusCode);
    }

    expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it("fails fast when the dashboard use case is not wired", () => {
    const app = Fastify({ logger: false });
    expect(() => registerComplianceAdminDashboardRoutes(app, {} as Container)).toThrow(
      /GetComplianceDashboard/,
    );
  });
});
