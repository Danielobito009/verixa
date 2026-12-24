import type {
  ActiveLegalHoldSummary,
  ComplianceDashboardSources,
  ConsentWithdrawalTrendPoint,
  DashboardPage,
  OpenErasureRequestSummary,
  OpenExportRequestSummary,
  RetentionRunHistoryEntry,
} from "../ports/compliance-dashboard.js";

export const COMPLIANCE_DASHBOARD_PANELS = [
  "exportRequests",
  "erasureRequests",
  "legalHolds",
  "retentionRuns",
  "consentWithdrawals",
] as const;

export type ComplianceDashboardPanelName = (typeof COMPLIANCE_DASHBOARD_PANELS)[number];

export const DEFAULT_DASHBOARD_LIST_LIMIT = 25;
export const MAX_DASHBOARD_LIST_LIMIT = 100;
export const DEFAULT_CONSENT_TREND_DAYS = 30;
export const MAX_CONSENT_TREND_DAYS = 90;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * A panel either carries data or says plainly that it cannot. An empty list
 * would be indistinguishable from "nothing is open", which for a compliance
 * officer is a reassuring answer the system has no right to give when the
 * subsystem behind the panel is not wired or is failing.
 */
export type DashboardPanel<TData> =
  | { readonly status: "ok"; readonly data: TData }
  | { readonly status: "unavailable"; readonly reason: "not-configured" | "source-failed" };

export interface ComplianceDashboard {
  readonly generatedAt: Date;
  readonly exportRequests?: DashboardPanel<DashboardPage<OpenExportRequestSummary>>;
  readonly erasureRequests?: DashboardPanel<DashboardPage<OpenErasureRequestSummary>>;
  readonly legalHolds?: DashboardPanel<DashboardPage<ActiveLegalHoldSummary>>;
  readonly retentionRuns?: DashboardPanel<readonly RetentionRunHistoryEntry[]>;
  readonly consentWithdrawals?: DashboardPanel<readonly ConsentWithdrawalTrendPoint[]>;
}

export interface GetComplianceDashboardQuery {
  /** Panels to build. Defaults to all of them. */
  readonly panels?: readonly ComplianceDashboardPanelName[];
  /** Maximum items per list panel. */
  readonly limit?: number;
  /** How many days of consent withdrawals to aggregate. */
  readonly trendDays?: number;
  readonly now?: Date;
}

function clampInteger(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), 1), max);
}

/**
 * Rebuilds each item from an explicit field list rather than passing the
 * adapter's object through. An adapter that returns a database row (and so
 * carries `subjectId`, an email, a free-text hold reason) must not be able to
 * widen what a list view exposes just by returning more than it was asked for.
 */
function exportRequest(item: OpenExportRequestSummary): OpenExportRequestSummary {
  return { requestId: item.requestId, status: item.status, requestedAt: item.requestedAt };
}

function erasureRequest(item: OpenErasureRequestSummary): OpenErasureRequestSummary {
  return {
    requestId: item.requestId,
    decision: item.decision,
    ...(item.deferredUntil === undefined ? {} : { deferredUntil: item.deferredUntil }),
    requestedAt: item.requestedAt,
  };
}

function legalHold(item: ActiveLegalHoldSummary): ActiveLegalHoldSummary {
  return {
    holdId: item.holdId,
    scope: item.scope,
    ...(item.context === undefined ? {} : { context: item.context }),
    ...(item.model === undefined ? {} : { model: item.model }),
    placedAt: item.placedAt,
  };
}

function retentionRun(item: RetentionRunHistoryEntry): RetentionRunHistoryEntry {
  return {
    ranAt: item.ranAt,
    policiesEvaluated: item.policiesEvaluated,
    applied: item.applied,
    alreadyApplied: item.alreadyApplied,
    skipped: item.skipped,
    requeued: item.requeued,
    refused: item.refused,
    failed: item.failed,
  };
}

function trendPoint(item: ConsentWithdrawalTrendPoint): ConsentWithdrawalTrendPoint {
  return { day: item.day, purpose: item.purpose, withdrawals: item.withdrawals };
}

function page<TIn, TOut>(
  source: DashboardPage<TIn>,
  limit: number,
  project: (item: TIn) => TOut,
): DashboardPage<TOut> {
  return {
    items: source.items.slice(0, limit).map(project),
    total: Math.max(source.total, source.items.length),
  };
}

/**
 * Aggregates the compliance subsystems' operational state for governance
 * admins. Read-only: it holds no repositories and calls no write path.
 *
 * One panel failing must not blank the others, and must not take the
 * governance view down during exactly the incident it is needed for, so each
 * panel is settled independently. The failure itself is reported as
 * `source-failed` without the underlying message, which can carry connection
 * strings or record identifiers.
 */
export class GetComplianceDashboard {
  constructor(private readonly sources: Partial<ComplianceDashboardSources>) {}

  async execute(query: GetComplianceDashboardQuery = {}): Promise<ComplianceDashboard> {
    const now = query.now ?? new Date();
    const wanted = new Set(query.panels ?? COMPLIANCE_DASHBOARD_PANELS);
    const limit = clampInteger(query.limit, DEFAULT_DASHBOARD_LIST_LIMIT, MAX_DASHBOARD_LIST_LIMIT);
    const trendDays = clampInteger(
      query.trendDays,
      DEFAULT_CONSENT_TREND_DAYS,
      MAX_CONSENT_TREND_DAYS,
    );
    const { sources } = this;

    const [exportRequests, erasureRequests, legalHolds, retentionRuns, consentWithdrawals] =
      await Promise.all([
        wanted.has("exportRequests")
          ? this.panel(sources.exportRequests, async (source) =>
              page(await source.listOpen({ limit }), limit, exportRequest),
            )
          : undefined,
        wanted.has("erasureRequests")
          ? this.panel(sources.erasureRequests, async (source) =>
              page(await source.listOpen({ limit }), limit, erasureRequest),
            )
          : undefined,
        wanted.has("legalHolds")
          ? this.panel(sources.legalHolds, async (source) =>
              page(await source.listActive({ limit }), limit, legalHold),
            )
          : undefined,
        wanted.has("retentionRuns")
          ? this.panel(sources.retentionRuns, async (source) =>
              (await source.listRecent({ limit })).slice(0, limit).map(retentionRun),
            )
          : undefined,
        wanted.has("consentWithdrawals")
          ? this.panel(sources.consentWithdrawals, async (source) =>
              (
                await source.withdrawalTrend({
                  since: new Date(now.getTime() - trendDays * MS_PER_DAY),
                  until: now,
                })
              ).map(trendPoint),
            )
          : undefined,
      ]);

    return {
      generatedAt: now,
      ...(exportRequests === undefined ? {} : { exportRequests }),
      ...(erasureRequests === undefined ? {} : { erasureRequests }),
      ...(legalHolds === undefined ? {} : { legalHolds }),
      ...(retentionRuns === undefined ? {} : { retentionRuns }),
      ...(consentWithdrawals === undefined ? {} : { consentWithdrawals }),
    };
  }

  private async panel<TSource, TData>(
    source: TSource | undefined,
    build: (source: TSource) => Promise<TData>,
  ): Promise<DashboardPanel<TData>> {
    if (source === undefined) return { status: "unavailable", reason: "not-configured" };
    try {
      return { status: "ok", data: await build(source) };
    } catch {
      return { status: "unavailable", reason: "source-failed" };
    }
  }
}
