# Verixa v1.0 Readiness Checklist

> **Status:** Aspirational. This checklist enumerates every gate v1.0 must clear. Update items as they're satisfied and re-run the automated checks after each change.

This document transforms "are we ready to launch v1.0?" from a subjective judgment call into an auditable, checkable list. Each item links to the issue(s) or CI gate that satisfies it. Where possible, gates are machine-checkable; manually verified items are noted.

**Run the automated check:** `pnpm check:readiness` (from repository root).

---

## Governance & Community

The foundation for a healthy, sustainable open-source project.

### Contributor-facing policies

- [ ] **CONTRIBUTING.md** (Issue #481)
  - Covers local setup linking Phase 01's tooling
  - Specifies branch and commit conventions per Issue #010 (Conventional Commits)
  - Documents how to run tests, linting, and coverage gates
  - Explains PR expectations and review process
  - Links to CODE_OF_CONDUCT.md, issue templates, and RFC process
  - **Evidence:** `CONTRIBUTING.md` exists and contains expected sections
  - **Automation:** ✓ Full (file presence and content patterns)

- [ ] **CODE_OF_CONDUCT.md** (Issue #482)
  - Contributor Covenant or equivalent well-known code of conduct
  - Includes real, monitored enforcement contact
  - Referenced from README, CONTRIBUTING.md, and issue/PR templates
  - **Evidence:** `CODE_OF_CONDUCT.md` at repo root with enforcement contact
  - **Automation:** ✓ Partial (file presence; human review of enforcement mechanism)

### Security & vulnerability disclosure

- [ ] **SECURITY.md** (Issue #483)
  - Describes supported versions
  - Documents private reporting path (GitHub private security advisories)
  - Specifies response SLA and triage timeline
  - Defines coordinated-disclosure window
  - References Phase 11's security posture and Phase 15's threat models
  - **Evidence:** `SECURITY.md` at repo root
  - **Automation:** ✓ Partial (file presence; human review of SLA realism)
  - **Linked to:** Issue #011 (Phase 11 security hardening)

### Versioning & releases

- [ ] **Versioning policy published** (Issue #492)
  - SemVer commitments documented
  - Breaking-change criteria defined per context (not just monorepo-wide)
  - Deprecation-notice lead time specified
  - Minimum supported versions for security patches documented
  - **File:** `docs/governance/VERSIONING.md`
  - **Automation:** ✓ Partial (file presence; human review of breaking-change definitions)
  - **Linked to:** Issue #370 (Phase 19 per-package versioning)

---

## Coverage Gates: Phase 02–24

Each bounded context is held to a measured quality floor. Gates listed below are enforced in CI and must pass on `main` before v1.0.

### Phase 02 onwards: Bounded-context coverage floors

- [ ] **Identity coverage gate** (Phase 02, Issue #037)
  - `packages/identity` test coverage ≥ 90% statements, 90% lines, 85% functions, 85% branches
  - Excludes application ports (interface-only, no executable statements)
  - Excludes database infrastructure (covered by contract suite running against real Postgres)
  - **CI check:** `pnpm --filter @verixa/identity run test:coverage`
  - **Automation:** ✓ Partial (CI enforces; local runs may differ)

- [ ] **Credentials coverage gate** (Phase 04, Issue #037)
  - `packages/credentials` coverage meets Phase 02 thresholds
  - **CI check:** `pnpm --filter @verixa/credentials run test:coverage`
  - **Automation:** ✓ Partial (CI enforces; local runs may differ)

- [ ] **Sessions coverage gate** (Issue #097, Issue #037)
  - `packages/sessions` coverage meets Phase 02 thresholds
  - Session and token logic held to same floor as identity (highest-stakes code)
  - **CI check:** `pnpm --filter @verixa/sessions run test:coverage`
  - **Automation:** ✓ Partial (CI enforces; local runs may differ)

- [ ] **Audit coverage gate** (Issue #197, Phase 10, Issue #037)
  - `packages/audit` coverage meets Phase 02 thresholds
  - Excludes Prisma adapters and operator CLI (covered by database-backed integration suite)
  - **Why:** This is code that decides whether tampering is _detectable_; an untested branch in chain verification is a security property that silently does not hold
  - **CI check:** `pnpm --filter @verixa/audit run test:coverage`
  - **Automation:** ✓ Partial (CI enforces; local runs may differ)

- [ ] **Verification coverage gate** (Issue #037)
  - `packages/verification` coverage meets Phase 02 thresholds
  - **CI check:** `pnpm --filter @verixa/verification run test:coverage`
  - **Automation:** ✓ Partial (CI enforces; local runs may differ)

- [ ] **Rate-limiting coverage gate** (Phase 15, Issue #298)
  - `packages/rate-limiting` coverage meets Phase 02 thresholds
  - **CI check:** `pnpm --filter @verixa/rate-limiting run test:coverage`
  - **Automation:** ✓ Partial (CI enforces; local runs may differ)

---

## Security & Threat Models

Security decisions are documented, threat models are published, and attack surfaces are understood.

- [ ] **Threat models published for all contexts** (Phase 11, Issue #011)
  - Each bounded context has threat model documentation in `docs/security/`
  - Examples per issue checklist:
    - Credential handling threat model (registration, login, password reset, account lockout)
    - Token design and storage (email verification, reset tokens, sessions, signing keys)
    - Multi-tenant data isolation & RLS bypass prevention
    - Audit log integrity and Stellar anchoring
    - Authorization policy evaluation
    - HTTP surface information disclosure
    - Injection hardening
  - **File locations:** `docs/security/threat-model-*.md`, `docs/security/*-security.md`
  - **Automation:** ✓ Partial (file presence; human review of completeness)

---

## Documentation & Learning Resources

v1.0 ships with documentation that teaches how to build identity infrastructure.

- [ ] **API surface documentation** (Issue #038 pattern)
  - Each package documents its public API and versioning contract
  - Public exports are stable and will not change without a major version bump
  - **File:** `packages/*/README.md` with API section
  - **Automation:** ✓ Partial (file presence; human review of completeness)

- [ ] **Architecture Decision Records** (Issue #011, Phase 11)
  - Existing ADRs in `planning/ARCHITECTURE.md` and decision-specific docs remain current
  - Rationale for each security-critical design decision is documented
  - Alternatives that were rejected are recorded (not just the chosen path)
  - **File locations:** `docs/architecture/adr-*.md` or inline in relevant modules
  - **Automation:** ✗ None (manual review)

---

## Infrastructure & Automation

CI/CD, deployment automation, and release machinery are production-ready.

- [ ] **Lockfile integrity check in CI** (Issue #215)
  - `pnpm-lock.yaml` is committed and verified before every install
  - Lockfile check runs before build, failing fast on mismatch
  - **CI step:** `.github/workflows/ci.yml` → "Check lockfile integrity"
  - **Automation:** ✓ Full (runs in CI; no manual step needed)

- [ ] **Malware scanning enabled** (Issue #216)
  - CI scans for malware indicators and polyglot binaries
  - Binary artifacts (images, compiled files) are scanned by Trivy
  - Known waivers are documented and periodically reviewed
  - **CI step:** `.github/workflows/ci.yml` → "Check for malware indicators" and Trivy scans
  - **Automation:** ✓ Full (runs in CI)

- [ ] **Migration safety checks enforced** (Issue #393, Issue #394)
  - Forward-only policy: destructive schema changes require data-preservation documentation
  - Zero-downtime policy: `NOT NULL` columns require DEFAULT or expand/contract pattern
  - **CI step:** `.github/workflows/ci.yml` → "Check migration safety and zero-downtime policy"
  - **Automation:** ✓ Full (script enforces)

- [ ] **Environment configuration matrix in sync** (Issue #389)
  - `docs/guides/deployment.md` environment matrix matches `packages/config/schema.ts`
  - All required variables are documented
  - Secrets are flagged as such
  - **CI step:** `.github/workflows/ci.yml` → "Verify environment configuration matrix sync"
  - **Automation:** ✓ Full (script enforces)

- [ ] **Database role verification in compose** (Issue #047, Phase 03)
  - Docker Compose stack uses unprivileged `verixa_app` role, not superuser
  - Row-Level Security is enforced and tested
  - App cannot issue DDL or bypass RLS
  - **CI step:** `.github/workflows/ci.yml` → `compose-database-roles` job
  - **Automation:** ✓ Full (script enforces)

- [ ] **Container image hardening verified** (Phase 20)
  - Production image does not run as root
  - No package manager (npm, pnpm) in runtime image
  - No compiler headers or build tooling in runtime image
  - Trivy scans for high/critical CVEs in OS and application dependencies
  - **CI step:** `.github/workflows/ci.yml` → `docker` job
  - **Automation:** ✓ Full (script enforces)

- [ ] **OpenAPI contract validated** (Phase 12, Issue #038)
  - `apps/api/openapi/openapi.yaml` passes Redocly linting
  - Generated SDK types (Issue #354) stay in sync with API surface
  - **CI step:** `.github/workflows/ci.yml` → "Validate OpenAPI contract"
  - **Automation:** ✓ Full (runs in CI)

---

## Critical Issues & Blockers

v1.0 ships with no open critical-severity issues.

- [ ] **No critical-severity issues blocking v1.0**
  - GitHub issues labeled `severity: critical` are either closed or have a documented exception
  - Exceptions are recorded as risk acknowledgments (documented in `SECURITY.md` or ADRs)
  - **Verification:** Manual — search GitHub issues for `is:open severity:critical`
  - **Automation:** ✗ None (requires human judgment)

---

## Deployment & Production Readiness

The project is deployable and runnable in production.

- [ ] **Docker image builds and starts successfully** (Phase 20)
  - Production Dockerfile builds without errors
  - Container starts and responds to `/health` endpoint
  - **CI step:** `.github/workflows/ci.yml` → `docker` job
  - **Automation:** ✓ Full (runs in CI)

- [ ] **E2E smoke tests pass** (Phase 21)
  - End-to-end HTTP smoke test validates API workflow
  - Testcontainers fallback (Postgres without service containers) works
  - **CI steps:** `.github/workflows/ci.yml` → `e2e` and `testcontainers` jobs
  - **Automation:** ✓ Full (runs in CI)

---

## How to Use This Checklist

### Before launching v1.0

1. **Run the automated check:**

   ```bash
   pnpm check:readiness
   ```

2. **Review the output** — items marked ✓ (full) are machine-verified; items marked ✓ (partial) need human review; items marked ✗ (none) require manual verification.

3. **Address failures:**
   - For automation gaps, implement the missing piece and re-run.
   - For manual items, verify by reading the referenced issue or documentation.
   - For blocking issues, either resolve them or document as acknowledged exceptions.

4. **Update this checklist** — mark items complete as they're satisfied. Commit and push to track progress toward v1.0.

### Why this structure

- **Issue links:** Each item traces to the work (GitHub issue) that satisfies it, connecting the checklist back to the codebase's decision history.
- **Partial automation:** Some gates are hard to fully automate (e.g., "do the docs teach well?") but can be partially automated (file presence, pattern matching). The distinction avoids false confidence.
- **Why explanations:** Comments explain the reasoning behind each gate so future maintainers understand the tradeoffs (e.g., why audit log coverage is non-negotiable, or why databases need tests with a real Postgres, not a mock).

---

## Verification Commands

Run these to verify the status of v1.0 readiness across different categories:

```bash
# Full automated check
pnpm check:readiness

# Governance & docs
test -f CONTRIBUTING.md && echo "✓ CONTRIBUTING.md" || echo "✗ CONTRIBUTING.md"
test -f CODE_OF_CONDUCT.md && echo "✓ CODE_OF_CONDUCT.md" || echo "✗ CODE_OF_CONDUCT.md"
test -f SECURITY.md && echo "✓ SECURITY.md" || echo "✗ SECURITY.md"
test -f docs/governance/VERSIONING.md && echo "✓ VERSIONING.md" || echo "✗ VERSIONING.md"

# Coverage gates (run in CI or locally with pnpm install && docker compose up -d postgres)
pnpm --filter @verixa/identity run test:coverage
pnpm --filter @verixa/credentials run test:coverage
pnpm --filter @verixa/sessions run test:coverage
pnpm --filter @verixa/audit run test:coverage
pnpm --filter @verixa/verification run test:coverage
pnpm --filter @verixa/rate-limiting run test:coverage

# CI checks
pnpm lint
pnpm typecheck
pnpm test

# Full CI pipeline (as run on main)
# See .github/workflows/ci.yml for the authoritative sequence
```

---

## FAQ

**Q: What if we can't satisfy a gate before v1.0?**

A: Document the exception in SECURITY.md or as an acknowledged ADR, explaining the risk and mitigation. Mark the item as `exception: <reason>` in this checklist. v1.0 is not a promise of perfection; it is a promise of visibility.

**Q: Can we launch with partial automation?**

A: Yes. The distinction between "full," "partial," and "none" reflects what's pragmatic to automate, not a threshold for readiness. If a gate is reliably verified by human review and linked to a documented issue, it counts.

**Q: Do all packages need coverage gates?**

A: No. Only packages judged to be highest-stakes (identity, sessions, audit, etc.) carry enforced coverage floors. See Issue #037 for the selection rationale. Other packages are tested but not gated.

**Q: How often should this checklist be re-run?**

A: Weekly during the launch push; daily the week before go-live. It is a progress tracker, not a one-time verification.
