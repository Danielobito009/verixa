import type { ErasureEligibilityDecision } from "../erasure-workflow.js";

/**
 * Read-only views behind the compliance admin dashboard.
 *
 * Each port answers one panel and nothing more. They are deliberately separate
 * from the write-side use cases (export, erasure, legal holds, consent): a
 * dashboard that reached into those would inherit their write paths and their
 * unredacted records. A summary type here is the *whole* of what a list view
 * may show, so adding a field is a privacy decision made in review, not a side
 * effect of someone widening a query.
 */

/** One page of a list plus the true total, so a capped list never reads as the full picture. */
export interface DashboardPage<TItem> {
  readonly items: readonly TItem[];
  readonly total: number;
}

export interface OpenExportRequestSummary {
  readonly requestId: string;
  readonly status: "queued" | "processing" | "ready-for-delivery";
  readonly requestedAt: Date;
}

export interface OpenErasureRequestSummary {
  readonly requestId: string;
  readonly decision: ErasureEligibilityDecision;
  readonly deferredUntil?: Date;
  readonly requestedAt: Date;
}

export interface ActiveLegalHoldSummary {
  readonly holdId: string;
  /** What the hold is scoped to. The subject or record itself is never listed. */
  readonly scope: "subject" | "record" | "model" | "context";
  readonly context?: string;
  readonly model?: string;
  readonly placedAt: Date;
}

export interface RetentionRunCounts {
  readonly policiesEvaluated: number;
  readonly applied: number;
  readonly alreadyApplied: number;
  readonly skipped: number;
  readonly requeued: number;
  readonly refused: number;
  readonly failed: number;
}

export interface RetentionRunHistoryEntry extends RetentionRunCounts {
  readonly ranAt: Date;
}

/** Withdrawals aggregated by calendar day (UTC, `YYYY-MM-DD`) and consent purpose. */
export interface ConsentWithdrawalTrendPoint {
  readonly day: string;
  readonly purpose: string;
  readonly withdrawals: number;
}

export interface OpenExportRequestSource {
  listOpen(query: { readonly limit: number }): Promise<DashboardPage<OpenExportRequestSummary>>;
}

export interface OpenErasureRequestSource {
  listOpen(query: { readonly limit: number }): Promise<DashboardPage<OpenErasureRequestSummary>>;
}

export interface ActiveLegalHoldSource {
  listActive(query: { readonly limit: number }): Promise<DashboardPage<ActiveLegalHoldSummary>>;
}

export interface RetentionRunHistorySource {
  /** Most recent runs first. */
  listRecent(query: { readonly limit: number }): Promise<readonly RetentionRunHistoryEntry[]>;
}

export interface ConsentWithdrawalTrendSource {
  /** Counts only. Implementations must not return per-subject rows. */
  withdrawalTrend(query: {
    readonly since: Date;
    readonly until: Date;
  }): Promise<readonly ConsentWithdrawalTrendPoint[]>;
}

/** Every panel's source. A deployment supplies the ones whose subsystem it runs. */
export interface ComplianceDashboardSources {
  readonly exportRequests: OpenExportRequestSource;
  readonly erasureRequests: OpenErasureRequestSource;
  readonly legalHolds: ActiveLegalHoldSource;
  readonly retentionRuns: RetentionRunHistorySource;
  readonly consentWithdrawals: ConsentWithdrawalTrendSource;
}
