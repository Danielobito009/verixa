# Privacy-by-design review checklist

GDPR Article 25 asks for data protection "by design and by default". In practice that means the
questions below get answered while a change is being written, when the answers are cheap, and not
during an audit, when they are expensive. Use this checklist on any pull request that adds or
changes how personal data is stored, used or shared.

Most pull requests touch none of it. If yours does not add a field, a purpose for using data, or a
new place data flows to, say so in the description and stop here.

## Why a checklist and a CI gate

A reviewer reading a diff sees the code that was added, not the thing that is missing. A new
`phoneNumber` column looks complete without a classification, a retention period or a consent
decision, and nothing in the diff points at the gap. So the one question a machine can answer
reliably, "is every new field classified?", is checked in CI. The rest need a human, which is what
this checklist is for.

The CI check (`pnpm run check:privacy-by-design`, workflow `privacy-check.yml`) compares the Prisma
schema against the base branch and fails when a field or model it adds has no entry in the
[classification registry](data-classification.md). It flags only additions. The registry also
asserts completeness at startup, but that fires after merge and cannot say which pull request caused
the gap. A pre-existing gap does not fail an unrelated change.

## The checklist

Copy this into the pull request description and tick what applies.

### 1. Data minimization

- [ ] Every new field is needed for a purpose the product already states, or the purpose is named in
      this PR.
- [ ] Where a coarser value would do (a year instead of a birth date, a boolean instead of a
      document), the coarser value is stored.
- [ ] Nothing is copied into logs, audit metadata, error messages or analytics events that does not
      have to be there. Audit entries carry identifiers, not personal data.

### 2. Purpose limitation

- [ ] The purpose the data is collected for is written down (PR description or code comment).
- [ ] New uses of existing data are compatible with the purpose it was collected for. If not, that
      needs its own consent purpose (see section 5), not a quiet reuse.

### 3. Classification tagging

- [ ] Every new Prisma field and model has an entry in
      `packages/compliance/infrastructure/classification-registry.ts`: its classification
      (`public`, `internal`, `sensitive`, `restricted`), whether it is personal data, and its
      subject scope. The CI gate enforces this one.
- [ ] If the field links to a person indirectly, its subject scope lets the data subject resolver
      find it, so access and erasure requests include it (see
      [data subject resolution](data-subject-resolution.md)).
- [ ] The classification was chosen on what the value could expose if leaked, not on how it is used.

### 4. Retention assignment

- [ ] The data has a retention policy: a period, the event that starts the clock, and what happens
      at the end (see [retention policies](retention-policies.md)).
- [ ] "Keep forever" is a decision with a stated reason, not an omission.
- [ ] Erasure is handled: the field is removed or anonymized by the erasure workflow (see
      [erasure](erasure.md)), or the reason it must be kept is recorded.

### 5. Consent requirement

- [ ] If the data is used for something the person must opt in to (marketing, analytics, sharing
      with a third party), the use is gated on a consent purpose (see [consent](consent.md)).
- [ ] The gated path is enforced at the point of action with `ConsentGuard`, not only at sign-up.
- [ ] Withdrawing consent stops the behaviour on the next attempt, and dependent features are
      reported through the dependent-feature check.

### 6. Access and portability

- [ ] The new data appears in the subject's export (see [data export](data-export.md)), which
      follows from classification being correct.

## Judgement calls

When an item is ticked "not applicable", one sentence on why is worth more than the tick. A future
reader cannot tell "considered and rejected" from "never thought about it" from a bare checkbox.
