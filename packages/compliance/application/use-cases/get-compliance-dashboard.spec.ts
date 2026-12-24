import { describe, expect, it, vi } from "vitest";

import type {
  ActiveLegalHoldSource,
  ComplianceDashboardSources,
  ConsentWithdrawalTrendSource,
  OpenErasureRequestSource,
  OpenExportRequestSource,
  RetentionRunHistorySource,
} from "../ports/compliance-dashboard.js";

import {
  COMPLIANCE_DASHBOARD_PANELS,
  DEFAULT_DASHBOARD_LIST_LIMIT,
  GetComplianceDashboard,
  MAX_CONSENT_TREND_DAYS,
  MAX_DASHBOARD_LIST_LIMIT,
} from "./get-compliance-dashboard.js";

const now = new Date("2026-06-30T12:00:00.000Z");
const earlier = new Date("2026-06-01T08:00:00.000Z");

function fullSources(): {
  readonly sources: ComplianceDashboardSources;
  readonly exportRequests: ReturnType<typeof vi.fn<OpenExportRequestSource["listOpen"]>>;
  readonly erasureRequests: ReturnType<typeof vi.fn<OpenErasureRequestSource["listOpen"]>>;
  readonly legalHolds: ReturnType<typeof vi.fn<ActiveLegalHoldSource["listActive"]>>;
  readonly retentionRuns: ReturnType<typeof vi.fn<RetentionRunHistorySource["listRecent"]>>;
  readonly consentWithdrawals: ReturnType<
    typeof vi.fn<ConsentWithdrawalTrendSource["withdrawalTrend"]>
  >;
} {
  const exportRequests = vi.fn<OpenExportRequestSource["listOpen"]>(() =>
    Promise.resolve({
      items: [{ requestId: "exp-1", status: "queued", requestedAt: earlier }],
      total: 1,
    }),
  );
  const erasureRequests = vi.fn<OpenErasureRequestSource["listOpen"]>(() =>
    Promise.resolve({
      items: [
        { requestId: "era-1", decision: "deferred", deferredUntil: now, requestedAt: earlier },
        { requestId: "era-2", decision: "eligible", requestedAt: earlier },
      ],
      total: 2,
    }),
  );
  const legalHolds = vi.fn<ActiveLegalHoldSource["listActive"]>(() =>
    Promise.resolve({
      items: [
        { holdId: "hold-1", scope: "model", context: "identity", model: "User", placedAt: earlier },
      ],
      total: 1,
    }),
  );
  const retentionRuns = vi.fn<RetentionRunHistorySource["listRecent"]>(() =>
    Promise.resolve([
      {
        ranAt: earlier,
        policiesEvaluated: 3,
        applied: 4,
        alreadyApplied: 1,
        skipped: 2,
        requeued: 1,
        refused: 0,
        failed: 0,
      },
    ]),
  );
  const consentWithdrawals = vi.fn<ConsentWithdrawalTrendSource["withdrawalTrend"]>(() =>
    Promise.resolve([{ day: "2026-06-29", purpose: "marketing", withdrawals: 7 }]),
  );
  return {
    sources: {
      exportRequests: { listOpen: exportRequests },
      erasureRequests: { listOpen: erasureRequests },
      legalHolds: { listActive: legalHolds },
      retentionRuns: { listRecent: retentionRuns },
      consentWithdrawals: { withdrawalTrend: consentWithdrawals },
    },
    exportRequests,
    erasureRequests,
    legalHolds,
    retentionRuns,
    consentWithdrawals,
  };
}

describe("GetComplianceDashboard", () => {
  it("reports each panel exactly as its source states it", async () => {
    const { sources } = fullSources();

    const dashboard = await new GetComplianceDashboard(sources).execute({ now });

    expect(dashboard.generatedAt).toBe(now);
    expect(dashboard.exportRequests).toEqual({
      status: "ok",
      data: {
        items: [{ requestId: "exp-1", status: "queued", requestedAt: earlier }],
        total: 1,
      },
    });
    expect(dashboard.erasureRequests).toEqual({
      status: "ok",
      data: {
        items: [
          { requestId: "era-1", decision: "deferred", deferredUntil: now, requestedAt: earlier },
          { requestId: "era-2", decision: "eligible", requestedAt: earlier },
        ],
        total: 2,
      },
    });
    expect(dashboard.legalHolds).toMatchObject({
      status: "ok",
      data: { total: 1, items: [{ holdId: "hold-1", scope: "model", model: "User" }] },
    });
    expect(dashboard.retentionRuns).toMatchObject({
      status: "ok",
      data: [{ ranAt: earlier, applied: 4, requeued: 1, failed: 0 }],
    });
    expect(dashboard.consentWithdrawals).toEqual({
      status: "ok",
      data: [{ day: "2026-06-29", purpose: "marketing", withdrawals: 7 }],
    });
  });

  it("builds only the requested panels and leaves other sources untouched", async () => {
    const built = fullSources();

    const dashboard = await new GetComplianceDashboard(built.sources).execute({
      panels: ["legalHolds"],
      now,
    });

    expect(Object.keys(dashboard).sort()).toEqual(["generatedAt", "legalHolds"]);
    expect(built.legalHolds).toHaveBeenCalledOnce();
    expect(built.exportRequests).not.toHaveBeenCalled();
    expect(built.erasureRequests).not.toHaveBeenCalled();
    expect(built.retentionRuns).not.toHaveBeenCalled();
    expect(built.consentWithdrawals).not.toHaveBeenCalled();
  });

  it("builds every panel by default", async () => {
    const dashboard = await new GetComplianceDashboard(fullSources().sources).execute({ now });

    for (const panel of COMPLIANCE_DASHBOARD_PANELS) {
      expect(dashboard[panel]?.status).toBe("ok");
    }
  });

  it("strips fields a source returns beyond the triage summary", async () => {
    const leaky = {
      requestId: "era-1",
      decision: "eligible",
      requestedAt: earlier,
      subjectId: "user-secret",
      email: "person@example.com",
    };
    const sources: Partial<ComplianceDashboardSources> = {
      erasureRequests: {
        listOpen: () =>
          Promise.resolve({
            items: [leaky as never],
            total: 1,
          }),
      },
      exportRequests: {
        listOpen: () =>
          Promise.resolve({
            items: [
              {
                requestId: "exp-1",
                status: "processing",
                requestedAt: earlier,
                subjectId: "user-secret",
                archiveUrl: "https://example.test/export.zip",
              } as never,
            ],
            total: 1,
          }),
      },
      legalHolds: {
        listActive: () =>
          Promise.resolve({
            items: [
              {
                holdId: "hold-1",
                scope: "subject",
                placedAt: earlier,
                subjectId: "user-secret",
                reason: "litigation involving Jane Doe",
              } as never,
            ],
            total: 1,
          }),
      },
      retentionRuns: {
        listRecent: () =>
          Promise.resolve([
            {
              ranAt: earlier,
              policiesEvaluated: 1,
              applied: 0,
              alreadyApplied: 0,
              skipped: 0,
              requeued: 0,
              refused: 0,
              failed: 1,
              lastError: "connection to db.internal:5432 refused",
            } as never,
          ]),
      },
      consentWithdrawals: {
        withdrawalTrend: () =>
          Promise.resolve([
            {
              day: "2026-06-29",
              purpose: "marketing",
              withdrawals: 1,
              subjectId: "user-secret",
            } as never,
          ]),
      },
    };

    const dashboard = await new GetComplianceDashboard(sources).execute({ now });
    const serialized = JSON.stringify(dashboard);

    expect(serialized).not.toContain("user-secret");
    expect(serialized).not.toContain("person@example.com");
    expect(serialized).not.toContain("Jane Doe");
    expect(serialized).not.toContain("export.zip");
    expect(serialized).not.toContain("db.internal");
  });

  it("marks a panel without a source as unavailable instead of empty", async () => {
    const { sources } = fullSources();
    const withoutHolds: Partial<ComplianceDashboardSources> = {
      exportRequests: sources.exportRequests,
      erasureRequests: sources.erasureRequests,
      retentionRuns: sources.retentionRuns,
      consentWithdrawals: sources.consentWithdrawals,
    };

    const dashboard = await new GetComplianceDashboard(withoutHolds).execute({ now });

    expect(dashboard.legalHolds).toEqual({ status: "unavailable", reason: "not-configured" });
    expect(dashboard.exportRequests?.status).toBe("ok");
  });

  it("isolates a failing source and does not leak its error", async () => {
    const built = fullSources();
    built.retentionRuns.mockRejectedValue(new Error("password=hunter2 host=db.internal"));

    const dashboard = await new GetComplianceDashboard(built.sources).execute({ now });

    expect(dashboard.retentionRuns).toEqual({ status: "unavailable", reason: "source-failed" });
    expect(JSON.stringify(dashboard)).not.toContain("hunter2");
    expect(dashboard.erasureRequests?.status).toBe("ok");
    expect(dashboard.consentWithdrawals?.status).toBe("ok");
  });

  it("caps list panels at the limit but keeps the true total", async () => {
    const built = fullSources();
    built.erasureRequests.mockResolvedValue({
      items: Array.from({ length: 5 }, (_, index) => ({
        requestId: `era-${index}`,
        decision: "eligible" as const,
        requestedAt: earlier,
      })),
      total: 40,
    });

    const dashboard = await new GetComplianceDashboard(built.sources).execute({
      panels: ["erasureRequests"],
      limit: 2,
      now,
    });

    expect(built.erasureRequests).toHaveBeenCalledWith({ limit: 2 });
    expect(dashboard.erasureRequests).toMatchObject({
      status: "ok",
      data: { total: 40, items: [{ requestId: "era-0" }, { requestId: "era-1" }] },
    });
  });

  it("never reports a total smaller than the items it returned", async () => {
    const built = fullSources();
    built.exportRequests.mockResolvedValue({
      items: [
        { requestId: "a", status: "queued", requestedAt: earlier },
        { requestId: "b", status: "queued", requestedAt: earlier },
      ],
      total: 0,
    });

    const dashboard = await new GetComplianceDashboard(built.sources).execute({
      panels: ["exportRequests"],
      now,
    });

    expect(dashboard.exportRequests).toMatchObject({ data: { total: 2 } });
  });

  it("clamps limit and trend window to their bounds", async () => {
    const built = fullSources();
    const useCase = new GetComplianceDashboard(built.sources);

    await useCase.execute({ limit: 10_000, trendDays: 10_000, now });
    await useCase.execute({ limit: 0, trendDays: -5, now });
    await useCase.execute({ limit: Number.NaN, trendDays: Number.NaN, now });

    expect(built.legalHolds).toHaveBeenNthCalledWith(1, { limit: MAX_DASHBOARD_LIST_LIMIT });
    expect(built.legalHolds).toHaveBeenNthCalledWith(2, { limit: 1 });
    expect(built.legalHolds).toHaveBeenNthCalledWith(3, { limit: DEFAULT_DASHBOARD_LIST_LIMIT });

    const windowDays = (call: number) => {
      const [query] = built.consentWithdrawals.mock.calls[call] ?? [];
      return query === undefined
        ? undefined
        : (query.until.getTime() - query.since.getTime()) / 86_400_000;
    };
    expect(windowDays(0)).toBe(MAX_CONSENT_TREND_DAYS);
    expect(windowDays(1)).toBe(1);
    expect(windowDays(2)).toBe(30);
  });

  it("defaults generatedAt to the current time", async () => {
    const before = Date.now();
    const dashboard = await new GetComplianceDashboard({}).execute();

    expect(dashboard.generatedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(dashboard.legalHolds).toEqual({ status: "unavailable", reason: "not-configured" });
  });
});
