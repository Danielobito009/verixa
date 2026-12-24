import { fileURLToPath } from "node:url";

import { Result } from "@verixa/shared-kernel";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import * as compliance from "./index.js";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

describe("@verixa/compliance public API", () => {
  /**
   * The runtime surface, spelled out. A snapshot of names rather than a
   * handful of `not.toHaveProperty` checks, because the failure this guards
   * against is a re-export added in passing: a negative list can only name the
   * leaks someone already thought of, while this one fails on any export that
   * no reviewer chose. Adding to the surface means editing this list, which is
   * the review step.
   *
   * Type-only exports leave nothing at runtime and so are not listed; ports
   * are interfaces and appear only as types.
   */
  const intendedRuntimeExports = [
    "COMPLIANCE_CONTEXTS",
    "COMPLIANCE_DASHBOARD_PANELS",
    "CONSENT_GRANTED_EVENT",
    "CONSENT_STATUSES",
    "CONSENT_WITHDRAWN_EVENT",
    "ClassificationRegistry",
    "ClassificationRegistryError",
    "ConsentAuditSubscriber",
    "ConsentGuard",
    "ConsentRecord",
    "ConsentRequiredError",
    "DATA_CLASSIFICATIONS",
    "DEFAULT_CONSENT_TREND_DAYS",
    "DEFAULT_DASHBOARD_LIST_LIMIT",
    "DataSubjectNotFoundError",
    "DataSubjectResolutionError",
    "DataSubjectResolver",
    "ExportUserData",
    "GetComplianceDashboard",
    "InMemoryClassifiedModelRegistry",
    "InMemoryConsentRecordRepository",
    "InMemoryRetentionActionLog",
    "MAX_CONSENT_TREND_DAYS",
    "MAX_DASHBOARD_LIST_LIMIT",
    "NO_DEPENDENT_FEATURES",
    "QueryConsentHistory",
    "RETENTION_ENFORCEMENT_ACTIONS",
    "RETENTION_ENFORCEMENT_TRIGGERS",
    "RETENTION_POST_EXPIRY_ACTIONS",
    "RETENTION_TRIGGER_EVENTS",
    "RecordConsent",
    "RetentionEnforcementJob",
    "RetentionPolicy",
    "RetentionPolicySet",
    "SUBJECT_SCOPES",
    "USER_DATA_EXPORT_SCHEMA",
    "USER_DATA_EXPORT_SCHEMA_VERSION",
    "WithdrawConsent",
    "assertClassificationRegistryComplete",
    "buildUserDataExport",
    "classificationRegistry",
    "collectPrismaScalarFields",
    "createDefaultClassificationRegistry",
    "isDataClassification",
    "isRetentionEnforcementAction",
    "isRetentionEnforcementTrigger",
    "isRetentionPostExpiryAction",
    "isRetentionTriggerEvent",
    "mapConsentEventToAudit",
    "serializeUserDataExport",
  ];

  it("exports exactly the intended runtime surface", () => {
    expect(Object.keys(compliance).sort()).toEqual([...intendedRuntimeExports].sort());
  });

  it("keeps ports and snapshots out of the runtime surface", () => {
    // Ports are TypeScript interfaces. If one of these appears as a runtime
    // value, an implementation class was exported where a contract belongs.
    for (const internal of [
      "ClassifiedModelSource",
      "ExportSubjectSource",
      "RetentionTarget",
      "RetentionLegalHoldGate",
      "RetentionActionLog",
      "OpenErasureRequestSource",
      "ErasureWorkflowUseCases",
    ]) {
      expect(compliance, internal).not.toHaveProperty(internal);
    }
  });

  it("builds the admin dashboard from nothing but the public surface", async () => {
    const dashboard = await new compliance.GetComplianceDashboard({}).execute({
      panels: ["legalHolds"],
    });

    expect(dashboard.legalHolds).toEqual({ status: "unavailable", reason: "not-configured" });
  });

  it("builds a retention catalog from nothing but the public surface", () => {
    const created = compliance.DATA_CLASSIFICATIONS.map((classification) =>
      compliance.RetentionPolicy.create(classification, 30, "creation", "flag-for-review"),
    );
    const policies = created.flatMap((result) => (Result.isOk(result) ? [result.value] : []));

    expect(policies).toHaveLength(compliance.DATA_CLASSIFICATIONS.length);
    expect(Result.isOk(compliance.RetentionPolicySet.create(policies))).toBe(true);
  });
});

/**
 * Runs the repository's real ESLint configuration, so what is verified is the
 * rule contributors actually hit — not a copy of it that could drift.
 *
 * Linted as the text of files that exist on disk, because the configuration is
 * type-aware and the TypeScript project service only knows files that belong
 * to a project.
 */
describe("deep-import boundary rule for @verixa/compliance", () => {
  const eslint = new ESLint({ cwd: repositoryRoot });

  async function boundaryViolations(code: string, filePath: string): Promise<string[]> {
    const [result] = await eslint.lintText(code, { filePath: `${repositoryRoot}${filePath}` });
    return (result?.messages ?? [])
      .filter((message) => message.ruleId === "no-restricted-imports")
      .map((message) => message.message);
  }

  it.each([
    "@verixa/compliance/domain/retention-policy.js",
    "@verixa/compliance/application/use-cases/get-compliance-dashboard.js",
    "@verixa/compliance/infrastructure/classification-registry.js",
  ])("rejects a deep import of %s from another package", async (specifier) => {
    const violations = await boundaryViolations(
      `export * from "${specifier}";\n`,
      "apps/api/src/composition-root.ts",
    );

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("`@verixa/compliance`");
  });

  it("allows importing from the package root", async () => {
    const violations = await boundaryViolations(
      'export { GetComplianceDashboard } from "@verixa/compliance";\n',
      "apps/api/src/composition-root.ts",
    );

    expect(violations).toEqual([]);
  });

  it("does not apply inside the compliance package itself", async () => {
    const violations = await boundaryViolations(
      'export * from "@verixa/compliance/domain/retention-policy.js";\n',
      "packages/compliance/index.ts",
    );

    expect(violations).toEqual([]);
  });
}, 120_000);
