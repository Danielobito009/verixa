// Curated public surface of @verixa/compliance. Nothing outside this package
// should import from a deep path (`@verixa/compliance/domain/...`,
// `@verixa/compliance/application/...`) — see docs/guides/domain-modeling.md
// ("Package encapsulation") and eslint.config.mjs's `no-restricted-imports`
// rule.

// Domain: classification and manifest shapes
export {
  COMPLIANCE_CONTEXTS,
  DATA_CLASSIFICATIONS,
  SUBJECT_SCOPES,
  isDataClassification,
} from "./domain/data-classification.js";
export type {
  ClassificationLookup,
  ClassifiedField,
  ComplianceContext,
  DataClassification,
  FieldClassification,
  SubjectScope,
} from "./domain/data-classification.js";
export type {
  DataSubjectContextManifest,
  DataSubjectManifest,
  DataSubjectModelManifest,
  DataSubjectRecord,
} from "./domain/data-subject-manifest.js";
export {
  isRetentionEnforcementAction,
  isRetentionEnforcementTrigger,
  RETENTION_ENFORCEMENT_ACTIONS,
  RETENTION_ENFORCEMENT_TRIGGERS,
} from "./domain/retention-enforcement.js";
export type {
  RetentionEnforcementAction,
  RetentionEnforcementTrigger,
} from "./domain/retention-enforcement.js";

// Domain: retention policy model
export {
  RETENTION_POST_EXPIRY_ACTIONS,
  RETENTION_TRIGGER_EVENTS,
  RetentionPolicy,
  RetentionPolicySet,
  isRetentionPostExpiryAction,
  isRetentionTriggerEvent,
} from "./domain/retention-policy.js";
export type {
  RetentionPeriodDays,
  RetentionPostExpiryAction,
  RetentionTriggerEvent,
} from "./domain/retention-policy.js";

// Domain: consent records
export {
  CONSENT_GRANTED_EVENT,
  CONSENT_STATUSES,
  CONSENT_WITHDRAWN_EVENT,
  ConsentRecord,
} from "./domain/consent-record.js";
export type {
  ConsentChangedEvent,
  ConsentRecordId,
  ConsentStatus,
  CreateConsentRecordInput,
} from "./domain/consent-record.js";

// Domain: GDPR export document
export type {
  ExportSubjectContextRecords,
  ExportSubjectManifest,
  ExportSubjectRecord,
} from "./domain/export-subject.js";
export { DataSubjectNotFoundError } from "./domain/errors/data-subject-not-found-error.js";
export {
  USER_DATA_EXPORT_SCHEMA,
  USER_DATA_EXPORT_SCHEMA_VERSION,
  buildUserDataExport,
  serializeUserDataExport,
} from "./domain/user-data-export.js";
export type {
  BuildUserDataExportInput,
  ExportFieldReference,
  UserDataExport,
  UserDataExportContext,
  UserDataExportModel,
} from "./domain/user-data-export.js";

// Application: ports for context-owned adapters
export type {
  ClassifiedModelRegistry,
  ClassifiedModelSource,
} from "./application/ports/classified-model-source.js";
export type { ExportSubjectSource } from "./application/ports/export-subject-source.js";

export type {
  ExpiredRetentionRecord,
  RetentionActionKey,
  RetentionActionLog,
  RetentionActionOutcome,
  RetentionActionRecord,
  RetentionApplyOutcome,
  RetentionHoldDecision,
  RetentionHoldQuery,
  RetentionLegalHoldGate,
  RetentionPolicyCatalog,
  RetentionPolicyView,
  RetentionTarget,
  RetentionTargetQuery,
} from "./application/ports/retention-enforcement.js";

export type { ConsentRecordRepository } from "./application/ports/consent-record-repository.js";
export { NO_DEPENDENT_FEATURES } from "./application/ports/consent-dependent-feature-check.js";
export type {
  ConsentChange,
  ConsentDependentFeatureCheck,
} from "./application/ports/consent-dependent-feature-check.js";

// Application: consent use cases and enforcement guard
export { RecordConsent } from "./application/use-cases/record-consent.js";
export type {
  ConsentChangeOutcome,
  RecordConsentCommand,
  RecordConsentError,
} from "./application/use-cases/record-consent.js";
export { WithdrawConsent } from "./application/use-cases/withdraw-consent.js";
export type {
  WithdrawConsentCommand,
  WithdrawConsentError,
} from "./application/use-cases/withdraw-consent.js";
export { QueryConsentHistory } from "./application/use-cases/query-consent-history.js";
export type {
  ConsentHistory,
  ConsentTimelineEntry,
  PurposeConsentTimeline,
  QueryConsentHistoryCommand,
} from "./application/use-cases/query-consent-history.js";
export { ConsentGuard, ConsentRequiredError } from "./application/guards/consent-guard.js";
export type {
  ConsentCheck,
  ConsentDenialReason,
  ConsentGuardError,
} from "./application/guards/consent-guard.js";

// Application: registry and cross-context resolver
export { InMemoryClassifiedModelRegistry } from "./application/classified-model-registry.js";
export {
  DataSubjectResolutionError,
  DataSubjectResolver,
} from "./application/data-subject-resolver.js";
export type {
  ErasureEligibilityDecision,
  ErasureEligibilityStatus,
  ErasureExecutionResult,
  ErasureRequestSnapshot,
  ErasureWorkflowUseCases,
} from "./application/erasure-workflow.js";

// Application: compliance admin dashboard read model
export type {
  ActiveLegalHoldSource,
  ActiveLegalHoldSummary,
  ComplianceDashboardSources,
  ConsentWithdrawalTrendPoint,
  ConsentWithdrawalTrendSource,
  DashboardPage,
  OpenErasureRequestSource,
  OpenErasureRequestSummary,
  OpenExportRequestSource,
  OpenExportRequestSummary,
  RetentionRunCounts,
  RetentionRunHistoryEntry,
  RetentionRunHistorySource,
} from "./application/ports/compliance-dashboard.js";
export {
  COMPLIANCE_DASHBOARD_PANELS,
  DEFAULT_CONSENT_TREND_DAYS,
  DEFAULT_DASHBOARD_LIST_LIMIT,
  GetComplianceDashboard,
  MAX_CONSENT_TREND_DAYS,
  MAX_DASHBOARD_LIST_LIMIT,
} from "./application/use-cases/get-compliance-dashboard.js";
export type {
  ComplianceDashboard,
  ComplianceDashboardPanelName,
  DashboardPanel,
  GetComplianceDashboardQuery,
} from "./application/use-cases/get-compliance-dashboard.js";

// Application: GDPR export use case
export { ExportUserData } from "./application/use-cases/export-user-data.js";
export type {
  ExportUserDataCommand,
  ExportUserDataError,
} from "./application/use-cases/export-user-data.js";

// Infrastructure: field classification registry for the Prisma schema
export {
  ClassificationRegistry,
  ClassificationRegistryError,
  assertClassificationRegistryComplete,
  classificationRegistry,
  collectPrismaScalarFields,
  createDefaultClassificationRegistry,
} from "./infrastructure/classification-registry.js";

// Infrastructure: scheduled retention enforcement
export { InMemoryRetentionActionLog } from "./infrastructure/in-memory-retention-action-log.js";
export { RetentionEnforcementJob } from "./infrastructure/jobs/retention-enforcement-job.js";
export type {
  RetentionEnforcementJobOptions,
  RetentionRunSummary,
} from "./infrastructure/jobs/retention-enforcement-job.js";

// Infrastructure: consent storage and audit integration
export { InMemoryConsentRecordRepository } from "./infrastructure/in-memory-consent-record-repository.js";
export {
  ConsentAuditSubscriber,
  mapConsentEventToAudit,
} from "./infrastructure/event-handlers/consent-audit-subscriber.js";
export type {
  ConsentAuditAction,
  ConsentAuditCommand,
  ConsentAuditRecorderPort,
} from "./infrastructure/event-handlers/consent-audit-subscriber.js";
