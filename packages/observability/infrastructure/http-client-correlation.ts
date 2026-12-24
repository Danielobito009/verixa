import { randomUUID } from "node:crypto";

import { getCorrelationId } from "./request-context.js";

/** Header the correlation ID travels in, both into the API and out to other services. */
export const CORRELATION_ID_HEADER = "x-request-id";

/**
 * The correlation ID to stamp on work leaving this request: the current one or, for work no
 * request started, a new one. Never `undefined`.
 */
export function currentOrNewCorrelationId(): string {
  return getCorrelationId() ?? randomUUID();
}

/**
 * Wraps `fetch` so every request carries the current correlation ID. The ID is read per call, not
 * when wrapping, so one client can serve many requests. A header the caller set itself is kept.
 */
export function createCorrelatedFetch(fetchFn: typeof fetch = globalThis.fetch): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    if (!headers.has(CORRELATION_ID_HEADER)) {
      headers.set(CORRELATION_ID_HEADER, currentOrNewCorrelationId());
    }
    return fetchFn(input, { ...init, headers });
  };
}
