# SDK quickstart

The TypeScript SDK lives in `packages/sdk` and is published to workspace
consumers as `@verixa/sdk`. It is deliberately thin: resource clients own paths
and request shapes, while the shared helpers own the parts every collection
needs — following cursors and building query params. Authentication, typed
errors, and generated types belong to their own roadmap issues, so this guide
covers the pagination and filtering surface available today.

```ts
import { VerixaClient, auditFilters } from "@verixa/sdk";

const client = new VerixaClient({ baseUrl: "http://localhost:3000" });
```

## Pagination

Verixa list endpoints use keyset cursors and return the same envelope:
`{ items, nextCursor, hasMore }`. The SDK turns that envelope into an
`AsyncIterableIterator`, so a whole result set looks like one loop:

```ts
for await (const event of client.audit.queryEvents({ limit: 100 })) {
  console.log(event.action);
}
```

The same helper backs the identity collection:

```ts
for await (const user of client.identity.listUsers()) {
  console.log(user.email);
}
```

Three properties are worth naming explicitly:

- **Lazy:** constructing the iterator does not issue a request. The first page
  is fetched when the first item is requested, and page _N+1_ is fetched only
  after page _N_ has been consumed. Walking 10,000 records with an early exit
  never allocates all 10,000 in an array.
- **Early exit:** `break`, `return`, or an exception from the loop calls the
  generator's `return()` hook. No further page is fetched. This is why the
  helper is an async generator rather than a `Promise<T[]>` with an optional
  `maxPages` argument — the latter would have to fetch everything before the
  caller could decide to stop.
- **Empty sets:** an empty first page completes after one request and yields
  nothing. There is no sentinel page and no off-by-one retry.

If the server reports `hasMore: true` but omits `nextCursor`, returns an empty
page, or repeats a cursor, iteration stops. Those responses cannot make
forward progress; throwing would turn a malformed page into a fatal error for a
read-only scan, while continuing would spin on the same request forever.

`paginatePages` is available when a caller needs the envelope itself (for
example, to record the last cursor for a later resume). `paginate` flattens
those pages into items and is the normal choice.

```ts
import { paginate, paginatePages } from "@verixa/sdk";

const items = paginate(fetchPage, { cursor: savedCursor, limit: 25 });
const pages = paginatePages(fetchPage, { limit: 25 });
```

`limit` is clamped to the API's 1–100 range. Both helpers accept a `PageFetcher`
— a function from `{ cursor?, limit }` to a page — so they can wrap any
cursor-based endpoint without importing a transport. A rejected alternative was
passing a URL into the iterator: that would make the helper responsible for
paths and query encoding, and every new endpoint would need a special case.

## Filtering

`auditFilters()` exposes only the parameters documented for `GET /v1/audit`
in `apps/api/openapi/openapi.yaml`: `actorId`, `subjectId`, `from`, and `to`.
The builder omits unset and blank values and serializes `Date` bounds to ISO
8601, matching the route's Zod query schema.

```ts
const filter = auditFilters().actorId("usr_123").from(new Date("2026-01-01T00:00:00Z")).build();

for await (const event of client.audit.queryEvents({ filter })) {
  console.log(event.id);
}
```

The same filter object is sent on every page. Dropping it after page one would
quietly widen the scan to unrelated actors and time ranges — a bug that is
easy to miss because each individual page still looks valid.

`QueryParamsBuilder` is the shared primitive for new resources. `sortParams`
builds sort params with names supplied by the caller:

```ts
sortParams({ field: "createdAt", direction: "desc" }, { field: "sort", direction: "order" });
// { sort: "createdAt", order: "desc" }
```

No current REST endpoint documents sort parameters, so no resource calls this
helper yet. Global `sortBy`/`sortOrder` constants were rejected: strict query
validation would reject them on endpoints that do not support sorting.

## Client core, errors, and retries

`VerixaClient` takes a `baseUrl`, optional headers, a custom `fetch` or a
whole custom `transport`, and request/response `interceptors` (requests run
in registration order, responses in reverse). The package builds to both ESM
(`dist/index.js`) and CJS (`dist/cjs/index.js`).

Failures throw typed errors parsed from the problem-details envelope —
`ValidationError`, `AuthError`, `ForbiddenError`, `NotFoundError`,
`ConflictError`, `RateLimitError`, `ServerError` — so consumers branch on the
class instead of parsing status codes:

```ts
import { RateLimitError } from "@verixa/sdk";

try {
  await client.get("/v1/audit");
} catch (error) {
  if (error instanceof RateLimitError) {
    console.log(`retry after ${error.retryAfterSeconds ?? "?"}s`);
  }
}
```

Retries are method-aware: only idempotent requests (safe methods, or any
method with an `idempotencyKey`) are retried, only on rate-limit/server
errors, with exponential backoff that honors `Retry-After`. A bare POST is
never auto-retried — blind retries of non-idempotent operations can duplicate
side effects. Configure via `retry: { maxRetries, baseDelayMs, maxDelayMs }`
or disable with `retry: false`.

## Generated API types

Request/response types under `packages/sdk/src/generated/` are generated from
the OpenAPI contract (`apps/api/openapi/openapi.yaml`, also served live at
`/docs/openapi.json`) rather than maintained by hand, because hand-written
copies drift silently: the API changes, the SDK still compiles, and callers
find out at runtime. Generating from the contract turns that into a compile
error or a visible diff.

```bash
pnpm --filter @verixa/sdk generate:types        # regenerate after a contract change
pnpm --filter @verixa/sdk check:types-drift     # what CI runs; fails on stale output
```

The generator (`packages/sdk/scripts/generate-types.ts`) also accepts a live
document: pass `--input http://localhost:3000/docs/openapi.json`. Output
ordering is sorted and stable, so regenerating an unchanged contract produces
no diff. The generated types are re-exported from `@verixa/sdk`; hand-written
resource clients should use them instead of redeclaring response shapes.

## What is public

Only what `packages/sdk/index.ts` exports is public API. Everything under
`src/` can change in any release. Two mechanisms keep that true: the package's
`exports` map exposes only the root, and an ESLint `no-restricted-imports`
rule rejects `@verixa/sdk/*` deep imports in source and in `tests/`.
`src/public-api.spec.ts` pins the exact list of runtime exports, so adding one
is a reviewed decision rather than a side effect of adding a file.

Some things are deliberately not exported, and each has a public replacement:

- `RetryPolicy` and `withRetry`: configure retries with the `retry` client
  option. Exporting the class would make its constructor and internals a
  compatibility promise for no gain.
- `sendWithInterceptors`: register `interceptors` on the client.
- `parseRetryAfter`: read `RateLimitError.retryAfterSeconds`.
- The Postman conversion helpers: build tooling, not client behaviour. The
  generator script imports them by path.

The Postman helpers were previously reachable from the package root. The
package had not been published yet and nothing in the repository imported them
from there, so this is not treated as a breaking change; if you imported them,
use `pnpm postman:generate` instead.

## Releasing the SDK

`@verixa/sdk` is published to npm by `.github/workflows/publish-sdk.yml`, so
projects outside this monorepo can `npm install @verixa/sdk` instead of linking
the workspace package.

To cut a release:

1. In a normal pull request, bump `version` in `packages/sdk/package.json`
   following [Semantic Versioning](https://semver.org/) (breaking change: major;
   `feat`: minor; `fix`: patch). Merge it.
2. Tag the merged commit and push the tag: `git tag sdk-v0.2.0 && git push origin sdk-v0.2.0`.
3. The workflow verifies, publishes with provenance, and creates a GitHub
   Release. Publishing waits for an approval on the `npm-publish` GitHub
   Environment, which is also where the `NPM_TOKEN` secret lives.

What the pipeline guarantees, and why it is built this way:

- **Blocked on tests and coverage.** The `publish` job `needs` the `verify`
  job, which runs lint, typecheck, the SDK tests with its coverage thresholds
  (`packages/sdk/vitest.config.ts`) and a dry-run publish. A failure in any of
  them stops the release. A manual `npm publish` ships whatever is checked out,
  including a version nobody tested; that is the failure this removes.
- **The tag must equal `package.json`.** `infra/ci/sdk-release.ts check-tag`
  fails the run if they differ, so npm never carries a version nobody tagged.
  The tag must also be reachable from `main`, so a tag on an unreviewed branch
  cannot publish. Tags use the `sdk-v` prefix because plain `vX.Y.Z` already
  triggers the platform release (`release.yml`), and the two version
  independently.
- **Provenance.** `pnpm publish --provenance` records which workflow run and
  commit built the package, so consumers can verify it came from this
  repository's CI and not a maintainer's laptop. It needs the job's `id-token`
  permission, which is granted to the publish job only.
- **Changelog from commit history.** The section for each release is generated
  from the [Conventional Commits](conventional-commits.md) that touched
  `packages/sdk` since the previous `sdk-v*` tag (`feat`, `fix`, `perf`,
  `revert` and breaking changes; `docs`, `test`, `ci` and `chore` are left
  out). It is written into `packages/sdk/CHANGELOG.md` inside the published
  tarball and used as the GitHub Release notes.
- **Dry run on every SDK pull request.** The same verify job runs on pull
  requests that touch `packages/sdk`, with `pnpm publish --dry-run` and no
  credential, so a change that would make the package unpublishable fails in
  review.

Judgement calls and the alternatives we rejected:

- **The workflow does not commit the changelog back to `main`.** That needs a
  token allowed to push to a protected branch, a larger grant than anything
  else in the workflow. The cost is that the repository's `CHANGELOG.md` holds
  the title and a note, while the per-release history lives in the published
  package and the GitHub Releases.
- **No automatic version bump.** Same reason, and a bump in a pull request is
  also reviewed by a human before it can ship.
- **No pre-release tags yet.** A `-rc` publish needs a non-`latest` dist-tag;
  the tag pattern is strict `sdk-vX.Y.Z` until that is designed rather than
  half-supported.
- **Not `semantic-release` for the SDK.** The repository's `semantic-release`
  run (see [Release Process](release-process.md)) versions the platform as one
  unit, from every commit on `main`. The SDK needs its own version line and a
  path-filtered history, so it has its own small, tested script instead of
  bending that setup.
