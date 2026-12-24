/**
 * The names a log record may use, and what each one means. A value logged as `userId` in one place
 * and `actor` in another cannot be found with one query, so a name is chosen once, here.
 *
 * `tests/ci/log-field-taxonomy.spec.ts` fails on a log call that uses any other name. To log
 * something new, reuse a name below if it fits, otherwise add one with its meaning, and list it in
 * docs/guides/observability.md.
 */

/** Added to every record by the logger itself, from the request context. */
export const CONTEXT_LOG_FIELDS = {
  "req.id": "Correlation ID of the request.",
  "trace.id": "OpenTelemetry trace ID.",
  "actor.id": "Authenticated user or API key.",
  route: "Route pattern, such as `/users/:id`; never the requested URL.",
} as const;

/**
 * Older spellings of the fields above, still emitted for existing log queries. A call site must
 * not use them.
 */
export const CONTEXT_LOG_FIELD_ALIASES = {
  correlationId: "req.id",
  traceId: "trace.id",
  actorId: "actor.id",
} as const satisfies Record<string, keyof typeof CONTEXT_LOG_FIELDS>;

/** Passed by the code that logs. */
export const EVENT_LOG_FIELDS = {
  "event.name": "What happened, as a stable machine-readable name.",
  err: "The error, serialized by pino.",
  metadata: "String details that belong to one event.",

  "auth.status": "Outcome of an authentication attempt.",
  bypassEvent: "Why a request was exempt from rate limiting.",
  cspReport: "Summary of a browser's CSP violation report.",
  plugin: "Name of the plugin concerned.",
  hook: "Plugin hook that was running.",
  signal: "Process signal received.",
  timeoutMs: "Time limit that applied, in milliseconds.",
  drainDelayMs: "Wait between failing readiness and closing, in milliseconds.",

  durationMs: "How long the operation took, in milliseconds.",
  sql: "SQL text of a slow query, with placeholders.",
  params: "Parameters of a slow query, with secrets redacted.",
  target: "Database component that reported a slow query.",

  type: "Name of an audit export or anchor funding alert. Other events use `event.name`.",
  format: "File format of an audit export.",
  recordCount: "Number of entries in an audit export.",
  truncated: "Whether an audit export stopped at its size limit.",
  context: "Caller's details about an audit export, as escaped JSON.",
  kind: "Reason for an anchor funding alert.",
  network: "Stellar network.",
  publicKey: "Stellar account.",
  availableXlm: "Spendable balance, in XLM.",
  thresholdXlm: "Balance below which an alert is raised, in XLM.",
  message: "Description of an anchor funding alert.",
  observedAt: "When the balance was read.",
} as const;

export type ContextLogField =
  keyof typeof CONTEXT_LOG_FIELDS | keyof typeof CONTEXT_LOG_FIELD_ALIASES;

/** Whether a call site may log a field under this name. */
export function isLogField(name: string): boolean {
  return Object.hasOwn(CONTEXT_LOG_FIELDS, name) || Object.hasOwn(EVENT_LOG_FIELDS, name);
}
