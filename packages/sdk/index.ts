// Curated public surface of @verixa/sdk. Only what is exported here is public: everything else
// under ./src is free to change without a breaking release. `package.json#exports` exposes only
// this file at runtime, and eslint.config.mjs's `no-restricted-imports` rule rejects
// `@verixa/sdk/*` deep imports at lint time, so the boundary holds in source as well as in
// `node_modules`. `src/public-api.spec.ts` pins the exact list of runtime exports: adding one is a
// deliberate, reviewed change to that test, not a side effect of a new file.
//
// Deliberately not exported (implementation, not API): `RetryPolicy` and `withRetry` (configure
// retries with the `retry` client option), `sendWithInterceptors` (use the `interceptors`
// option), `parseRetryAfter` (read `RateLimitError.retryAfterSeconds`), and the Postman
// conversion helpers (build tooling, used by scripts/generate-postman-collection.ts by path).

export {
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  paginate,
  paginatePages,
  type Page,
  type PageFetcher,
  type PageRequest,
  type PaginationOptions,
} from "./src/pagination.js";

export {
  QueryParamsBuilder,
  auditFilters,
  createAuditFilters,
  sortParams,
  type AuditFilters,
  type QueryParams,
  type QueryValue,
  type Sort,
  type SortDirection,
  type SortParamNames,
} from "./src/filters.js";

export {
  UsersResource,
  type CreateUserInput,
  type UsersResourceOptions,
} from "./src/resources/users.js";
export {
  RolesResource,
  type AssignRoleInput,
  type SdkRole,
  type SdkRoleAssignment,
} from "./src/resources/roles.js";
export {
  OrganizationsResource,
  type CreateOrganizationInput,
  type SdkOrganization,
} from "./src/resources/organizations.js";
export type { MutatingRequestClient } from "./src/resources/admin.js";
export { VerixaClient, type RequestClient, type VerixaClientOptions } from "./src/client.js";

export {
  AuditResource,
  type AuditEvent,
  type ListAuditEventsOptions,
} from "./src/resources/audit.js";

export {
  IdentityResource,
  type IdentityResourceOptions,
  type ListUsersOptions,
  type SdkUser,
} from "./src/resources/identity.js";

export type * from "./src/generated/api-types.js";
export {
  AuthError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  ServerError,
  ValidationError,
  VerixaApiError,
  errorFromResponse,
  type ProblemDetails,
} from "./src/errors.js";
export type { RetryPolicyOptions } from "./src/retry-policy.js";
export {
  FetchTransport,
  type Interceptors,
  type RequestInterceptor,
  type ResponseInterceptor,
  type Transport,
  type TransportRequest,
  type TransportResponse,
} from "./src/transport.js";
export type { RequestOptions } from "./src/client.js";
