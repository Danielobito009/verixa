import type { RequestClient, RequestOptions } from "../client.js";

/**
 * A client that can also send mutating requests. Kept separate from
 * `RequestClient` (read-only, `get` only) so the existing read resources and
 * their test fakes do not have to grow methods they never call.
 */
export interface MutatingRequestClient extends RequestClient {
  request<T>(path: string, options?: RequestOptions): Promise<T>;
}

/** Path segments come from operator input, so they are always encoded. */
export function segment(value: string): string {
  return encodeURIComponent(value);
}
