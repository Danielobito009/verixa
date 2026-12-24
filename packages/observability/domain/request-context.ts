/**
 * What is known about the request currently being served. Plain data: how it follows the request
 * across `await`s is the infrastructure layer's concern.
 */
export interface RequestContextData {
  readonly correlationId: string;
  readonly traceId?: string | undefined;
  /** Absent until the request is authenticated. */
  readonly actorId?: string | undefined;
  /** Route pattern (`/users/:id`), never the requested URL. */
  readonly route?: string | undefined;
  readonly [key: string]: unknown;
}
