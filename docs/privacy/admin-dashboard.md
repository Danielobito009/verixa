# Compliance admin dashboard

Read-only endpoints that let governance staff see the state of the compliance
subsystems (open export and erasure requests, active legal holds, retention-job
history, consent-withdrawal trends) without querying the database. The use case
is [`GetComplianceDashboard`](../../packages/compliance/application/use-cases/get-compliance-dashboard.ts),
the ports it reads are in
[`compliance-dashboard.ts`](../../packages/compliance/application/ports/compliance-dashboard.ts),
and the routes are in
[`admin-dashboard.ts`](../../apps/api/src/routes/compliance/admin-dashboard.ts).

## API

Always mounted at `/v1/compliance/admin/dashboard`: `buildContainer` creates a
`GetComplianceDashboard` unless the deployment supplies its own. The default has
no panel sources, because none of the subsystems behind the panels has an
adapter on `main` yet (export requests, legal holds, consent withdrawal counts
and retention run history), so every panel reports `unavailable:
not-configured`. The permission check still runs first, which means the
endpoint is already a safe place to hang each source as it lands: pass
`complianceDashboard: new GetComplianceDashboard({ ...sources })` to
`buildContainer`.

| Method and path                                      | Panel                                       |
| ---------------------------------------------------- | ------------------------------------------- |
| `GET /v1/compliance/admin/dashboard`                 | All panels                                  |
| `GET /v1/compliance/admin/dashboard/export-requests` | Open data-export requests                   |
| `GET .../erasure-requests`                           | Open erasure requests and their eligibility |
| `GET .../legal-holds`                                | Active legal holds                          |
| `GET .../retention-runs`                             | Recent retention-job runs, newest first     |
| `GET .../consent-withdrawals`                        | Consent withdrawals per day and purpose     |

Query parameters, all optional: `limit` (1 to 100, default 25) caps each list
panel; `trendDays` (1 to 90, default 30) sets the consent-withdrawal window.
Values outside the range are rejected with `400`.

### Permission

Every route requires the `compliance:dashboard:read` permission, checked against
the authenticated user (`X-User-Id`) before any panel source is queried. A caller
without it gets `403` and no source is touched.

```http
GET /v1/compliance/admin/dashboard?limit=10&trendDays=7
X-User-Id: admin_1
```

```json
{
  "generatedAt": "2026-12-24T04:27:31.510Z",
  "exportRequests": { "status": "unavailable", "reason": "not-configured" },
  "erasureRequests": {
    "status": "ok",
    "data": {
      "items": [
        {
          "requestId": "erase_8f12",
          "decision": "deferred",
          "deferredUntil": "2027-01-15T00:00:00.000Z",
          "requestedAt": "2026-06-01T08:00:00.000Z"
        }
      ],
      "total": 3
    }
  },
  "legalHolds": { "status": "unavailable", "reason": "not-configured" },
  "retentionRuns": {
    "status": "ok",
    "data": [
      {
        "ranAt": "2026-06-01T08:00:00.000Z",
        "policiesEvaluated": 4,
        "applied": 12,
        "alreadyApplied": 0,
        "skipped": 2,
        "requeued": 1,
        "refused": 0,
        "failed": 0
      }
    ]
  },
  "consentWithdrawals": {
    "status": "ok",
    "data": [{ "day": "2026-06-29", "purpose": "marketing", "withdrawals": 7 }]
  }
}
```

Without an authenticated user the response is `401 AUTHENTICATION_FAILED`; with
an authenticated user lacking the permission it is `403 FORBIDDEN`.

## What a list view may show

"Authorised to manage compliance" is not the same as "needs to see raw personal
data". Each panel is reduced to what a person triaging the queue needs:

| Panel               | Shown                                                           | Deliberately not shown                                   |
| ------------------- | --------------------------------------------------------------- | -------------------------------------------------------- |
| Export requests     | Request id, status, when requested                              | Subject id, the export contents, the delivery link       |
| Erasure requests    | Request id, eligibility decision, deferral date, when requested | Subject id, the denial reason text, what would be erased |
| Legal holds         | Hold id, scope kind, context and model, when placed             | The held subject or record id, the free-text reason      |
| Retention runs      | Counts of applied, requeued, refused and failed                 | Record ids, error messages                               |
| Consent withdrawals | Count per day and purpose                                       | Who withdrew                                             |

The filtering is done by the use case, not trusted to the adapters. Each item is
rebuilt from an explicit field list, so an adapter that returns a whole database
row (and so carries a `subjectId` or an email) cannot widen a list view by
accident. The test that proves it feeds adapters extra fields and asserts none
reach the response
([`get-compliance-dashboard.spec.ts`](../../packages/compliance/application/use-cases/get-compliance-dashboard.spec.ts)).
The route test asserts the same over HTTP.

**Why a request id is enough.** A compliance officer can see that request
`erase_8f12` is deferred and until when, which is what triage needs. Whose request
it is stays out of this view on purpose: the erasure routes only ever show a
request to its own subject, and a dashboard that could name the subject would be
a back door around that rule.

## Decisions

**A panel that cannot be read says so, and is never empty.** Each panel is
`ok` (with data) or `unavailable` (`not-configured` or `source-failed`). An empty
list is a claim: "nothing is open". Reporting it when the subsystem is not wired
or is failing would be a reassuring statement the dashboard has no basis for, and
it would arrive during exactly the incident the dashboard is for. The rejected
alternative, returning `[]` for a missing source, is simpler for clients and
wrong in the one case that matters.

**One failing source does not fail the request.** Panels are settled
independently, so a broken retention-history store does not hide open erasure
requests. The failure is reported as `source-failed` without its message, which
can carry connection details or record identifiers. Rejected: a `502` for the
whole dashboard, which is simpler and makes a partial outage total.

**`total` is returned alongside the capped list.** A list limited to 25 items
that hides 400 open requests would look like a quiet day. The total is reported
and never less than the items returned.

**One permission, not one per panel.** Every panel is already reduced to triage
fields, so none is meaningfully more sensitive than another. Per-panel
permissions would add five things to administer without reducing what a holder
can learn.

**Each route has its own, lower rate limit.** The routes declare 30 requests
per minute per caller instead of inheriting the global default of 100. One
dashboard request fans out to up to five subsystem reads and only a few
governance staff use the view, so the lower ceiling costs them nothing and
bounds the load a stolen or misbehaving credential can place on the stores
behind it. The route test sends 31 requests and expects the last to be refused.

**Route handlers hold no logic.** They authenticate, authorise, validate with
JSON Schema and call the use case. Capping, field filtering and failure handling
live in the use case, where they are tested without HTTP.

## Wiring status

The dashboard is built against read-only ports, one per panel. Which panels show
data depends on which subsystems exist in your deployment:

- **Implemented elsewhere in this repository and ready to adapt:** retention-run
  history (the job already returns a `RetentionRunSummary` per run).
- **Awaiting their subsystems:** export requests, legal holds and consent
  withdrawals. Those use cases were open roadmap issues when this was written, so
  there is nothing for an adapter to read yet. Until a deployment supplies a
  source, the panel reports `unavailable: not-configured` rather than guessing.
- **Erasure requests:** the workflow exposes lookup by id but no listing, so an
  adapter needs a listing query added to that subsystem first.

A deployment wires the dashboard by passing `complianceDashboard:
new GetComplianceDashboard({ ...sources })` in the container overrides.

## Not in scope here

Recording an audit entry each time an administrator views the dashboard. It is
worth doing, since reading compliance state is itself sensitive, but it ties
dashboard availability to audit-log availability, and that trade-off deserves its
own decision.
