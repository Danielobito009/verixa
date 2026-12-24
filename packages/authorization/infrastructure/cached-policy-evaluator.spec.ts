import { InMemoryCachePort, type CachePort } from "@verixa/shared-kernel";
import { describe, expect, it } from "vitest";

import type { AuthorizationEvaluator } from "../application/ports/authorization-evaluator.js";
import type {
  PolicyDecisionPoint,
  PolicyEvaluation,
} from "../application/ports/policy-decision-point.js";
import type {
  RoleDecision,
  RolePermissionGate,
} from "../application/ports/role-permission-gate.js";
import { AuthorizationService } from "../application/services/authorization-service.js";
import { emptyAttributeContext, type AuthorizationRequest } from "../domain/attribute-context.js";
import type { AuthorizationDecision } from "../domain/authorization-decision.js";

import { CachedPolicyEvaluator } from "./cached-policy-evaluator.js";

const REQUEST: AuthorizationRequest = {
  subject: { subjectId: "usr_1", tenantId: "org_1" },
  action: "documents:read",
  resource: { resourceType: "document", resourceId: "doc_1" },
  context: {
    ...emptyAttributeContext(),
    subject: { clearance: "internal" },
    resource: { ownerId: "usr_1" },
  },
};

const DECISION: AuthorizationDecision = {
  effect: "PERMIT",
  source: "composition",
  reason: "ABAC policy permit",
  matchedPolicyIds: ["pol_1"],
};

class CountingEvaluator implements AuthorizationEvaluator {
  calls = 0;

  constructor(private readonly decision: AuthorizationDecision = DECISION) {}

  authorize(): Promise<AuthorizationDecision> {
    this.calls += 1;
    return Promise.resolve(this.decision);
  }
}

class MutableRoleGate implements RolePermissionGate {
  calls = 0;
  granted = true;

  check(): Promise<RoleDecision> {
    this.calls += 1;
    return Promise.resolve(
      this.granted
        ? {
            kind: "grant",
            reason: "role grant",
            roles: ["viewer"],
            permissions: ["documents:read"],
          }
        : { kind: "no-match", reason: "no role grant", roles: [], permissions: [] },
    );
  }
}

class CountingPolicyDecisionPoint implements PolicyDecisionPoint {
  calls = 0;

  evaluate(): Promise<PolicyEvaluation> {
    this.calls += 1;
    return Promise.resolve({
      effect: "NOT_APPLICABLE",
      reason: "No applicable policy",
      matchedPolicyIds: [],
    });
  }
}

class FailingCache implements CachePort {
  get<T>(): Promise<T | null> {
    return Promise.reject(new Error("cache read failed"));
  }

  set(): Promise<void> {
    return Promise.reject(new Error("cache write failed"));
  }

  del(): Promise<void> {
    return Promise.reject(new Error("cache delete failed"));
  }

  invalidatePattern(): Promise<number> {
    return Promise.reject(new Error("cache invalidation failed"));
  }
}

describe("CachedPolicyEvaluator", () => {
  it("serves repeated identical checks from cache without re-evaluating", async () => {
    const delegate = new CountingEvaluator();
    const evaluator = new CachedPolicyEvaluator(delegate, new InMemoryCachePort());

    await expect(evaluator.authorize(REQUEST)).resolves.toEqual(DECISION);
    await expect(evaluator.authorize(REQUEST)).resolves.toEqual(DECISION);

    expect(delegate.calls).toBe(1);
  });

  it("does not collide when only an attribute context differs", async () => {
    const delegate = new CountingEvaluator();
    const evaluator = new CachedPolicyEvaluator(delegate, new InMemoryCachePort());

    await evaluator.authorize(REQUEST);
    await evaluator.authorize({
      ...REQUEST,
      context: {
        ...emptyAttributeContext(),
        subject: { clearance: "top-secret" },
        resource: { ownerId: "usr_1" },
      },
    });

    expect(delegate.calls).toBe(2);
  });

  it("re-evaluates after the short permission-check TTL expires", async () => {
    let now = 0;
    const cache = new InMemoryCachePort(() => now);
    const delegate = new CountingEvaluator();
    const evaluator = new CachedPolicyEvaluator(delegate, cache, { ttlSeconds: 60 });

    await evaluator.authorize(REQUEST);
    now = 60_000;
    await evaluator.authorize(REQUEST);

    expect(delegate.calls).toBe(2);
  });

  it("invalidates cached allows synchronously on a revocation", async () => {
    const gate = new MutableRoleGate();
    const policy = new CountingPolicyDecisionPoint();
    const service = new AuthorizationService(gate, policy);
    const evaluator = new CachedPolicyEvaluator(service, new InMemoryCachePort());

    const before = await evaluator.authorize(REQUEST);
    expect(before.effect).toBe("PERMIT");
    expect(gate.calls).toBe(1);
    expect(policy.calls).toBe(1);

    const cached = await evaluator.authorize(REQUEST);
    expect(cached.effect).toBe("PERMIT");
    expect(gate.calls).toBe(1);

    gate.granted = false;
    await evaluator.invalidatePermissionDecisions();

    const after = await evaluator.authorize(REQUEST);
    expect(after.effect).toBe("DENY");
    expect(gate.calls).toBe(2);
  });

  it("degrades to direct evaluation when cache reads and writes fail", async () => {
    const delegate = new CountingEvaluator();
    const degraded: string[] = [];
    const evaluator = new CachedPolicyEvaluator(delegate, new FailingCache(), {
      onCacheError: (operation) => degraded.push(operation),
    });

    await expect(evaluator.authorize(REQUEST)).resolves.toEqual(DECISION);
    expect(delegate.calls).toBe(1);
    expect(degraded).toEqual(["get", "set"]);
  });

  it("surfaces invalidation failures instead of silently leaving stale entries", async () => {
    const evaluator = new CachedPolicyEvaluator(new CountingEvaluator(), new FailingCache());

    await expect(evaluator.invalidatePermissionDecisions()).rejects.toThrow(
      "cache invalidation failed",
    );
  });

  it("drops one exact request on invalidateRequest and everything on invalidateAll", async () => {
    const delegate = new CountingEvaluator();
    const evaluator = new CachedPolicyEvaluator(delegate, new InMemoryCachePort());
    const other: AuthorizationRequest = { ...REQUEST, action: "documents:write" };
    await evaluator.authorize(REQUEST);
    await evaluator.authorize(other);
    expect(delegate.calls).toBe(2);

    await evaluator.invalidateRequest(REQUEST);
    await evaluator.authorize(REQUEST);
    await evaluator.authorize(other);
    expect(delegate.calls).toBe(3);

    await evaluator.invalidateAll();
    await evaluator.authorize(REQUEST);
    await evaluator.authorize(other);
    expect(delegate.calls).toBe(5);
  });

  it("surfaces a failed exact-request eviction", async () => {
    const reported: string[] = [];
    const evaluator = new CachedPolicyEvaluator(new CountingEvaluator(), new FailingCache(), {
      onCacheError: (operation) => reported.push(operation),
    });

    await expect(evaluator.invalidateRequest(REQUEST)).rejects.toThrow("cache delete failed");
    expect(reported).toEqual(["invalidate"]);
  });

  it("never caches a fail-closed decision, so recovery is seen at once", async () => {
    const delegate = new CountingEvaluator({
      effect: "DENY",
      source: "fail-closed",
      reason: "policy store unavailable",
      matchedPolicyIds: [],
    });
    const evaluator = new CachedPolicyEvaluator(delegate, new InMemoryCachePort());

    await evaluator.authorize(REQUEST);
    await evaluator.authorize(REQUEST);

    expect(delegate.calls).toBe(2);
  });

  it("bypasses the cache for a request whose attributes cannot be fingerprinted", async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    const request = {
      ...REQUEST,
      context: { ...REQUEST.context, environment: cyclic },
    } as unknown as AuthorizationRequest;
    const delegate = new CountingEvaluator();
    const evaluator = new CachedPolicyEvaluator(delegate, new InMemoryCachePort());

    await evaluator.authorize(request);
    await evaluator.authorize(request);
    await evaluator.invalidateRequest(request);

    expect(delegate.calls).toBe(2);
  });
});
