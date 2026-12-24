import type { ConsentStatus } from "../../domain/consent-record.js";

export interface ConsentChange {
  readonly subjectId: string;
  readonly purpose: string;
  readonly status: ConsentStatus;
}

/**
 * Reports the active features that rely on a purpose, so a consent change can be followed up (for
 * example by stopping a scheduled marketing send). Returns the names of the affected features, or
 * an empty list when nothing depends on the purpose.
 */
export interface ConsentDependentFeatureCheck {
  check(change: ConsentChange): Promise<readonly string[]>;
}

/** Used when no feature has registered a dependency on any purpose. */
export const NO_DEPENDENT_FEATURES: ConsentDependentFeatureCheck = {
  check: () => Promise.resolve([]),
};
