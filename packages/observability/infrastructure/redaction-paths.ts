/**
 * Field names whose values are credentials or secrets and must never reach a log line. Each name
 * is expanded to the top level plus one and two levels of nesting by {@link expand}, so a secret
 * is caught whether it is logged directly (`{ token }`), inside a request context
 * (`{ context: { token } }`) or inside a request object (`{ req: { body: { token } } }`).
 *
 * Wider than `password`/`token` on purpose: the request-context work adds fields whose names
 * nobody enumerated up front, and a missing name is a leak, whereas an extra name is a harmless
 * `[REDACTED]`.
 */
const SENSITIVE_FIELDS: readonly string[] = [
  "password",
  "newPassword",
  "currentPassword",
  "token",
  "accessToken",
  "refreshToken",
  "idToken",
  "csrfToken",
  "secret",
  "clientSecret",
  "apiKey",
  "privateKey",
  "authorization",
  "cookie",
  // Secret-bearing configuration keys, so logging a config object cannot leak them.
  "SESSION_ACCESS_TOKEN_SECRET",
  "TOKEN_SIGNING_KEYS",
  "DATABASE_URL",
  "REDIS_URL",
  "STELLAR_ANCHOR_SECRET_KEY",
  "OTEL_EXPORTER_OTLP_HEADERS",
];

/**
 * Header names that carry credentials. Header names are lowercase on the wire in Node, and
 * contain hyphens, so they are written in bracket form.
 */
const SENSITIVE_HEADERS: readonly string[] = [
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
  "x-csrf-token",
];

/** Property accessor in pino path syntax: `.name`, or `["name"]` when the name has hyphens. */
function member(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? `.${name}` : `["${name}"]`;
}

/** `name`, `*.name` and `*.*.name`. */
function expand(name: string): string[] {
  const bare = member(name);
  return [bare.startsWith(".") ? name : bare, `*${bare}`, `*.*${bare}`];
}

/** Carriers that hold a headers map: a logged request, response, or request-context copy. */
const HEADER_CARRIERS: readonly string[] = ["req", "res", "request", "response", "context"];

/** `req.headers.cookie`, `*.req.headers.cookie`, `headers.cookie`, ... for every sensitive header. */
function headerPaths(): string[] {
  const prefixes = ["", ...HEADER_CARRIERS.map((carrier) => `${carrier}.`)];
  return prefixes.flatMap((prefix) =>
    SENSITIVE_HEADERS.flatMap((header) => [
      `${prefix}headers${member(header)}`,
      `*.${prefix}headers${member(header)}`,
    ]),
  );
}

/**
 * Pino `redact` paths applied to every contextual logger. Trace and span IDs and the correlation
 * ID are deliberately absent: they are identifiers meant to be logged and searched. Anything
 * credential-like that rides along in the request context is not.
 */
export const REDACTION_PATHS: readonly string[] = [
  ...new Set([...SENSITIVE_FIELDS.flatMap(expand), ...headerPaths()]),
];
