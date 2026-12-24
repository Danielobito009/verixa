/** RFC 9562 UUID, any version. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Whether a correlation ID received from outside may be reused. It ends up in every log line, in
 * response headers and in requests to other services, so only a UUID is accepted: a fixed length
 * and alphabet leaves no room for forged log fields, markup or oversized values.
 */
export function isValidCorrelationId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}
