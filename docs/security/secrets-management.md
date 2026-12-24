# Secrets Management Policy

How Verixa loads, validates, redacts, and rotates secrets — and why each
safeguard is enforced at startup rather than left as an engineering convention.

Implementation:

- `packages/config/secrets.ts` — typed secret loader (`loadSecrets`),
  placeholder detection (`isPlaceholderSecret`), and `redactConfigForLogging`.
- `packages/config/schema.ts` — rejects placeholder
  `SESSION_ACCESS_TOKEN_SECRET` values in `loadConfig`.
- `packages/config/signing-keys.ts` — validates asymmetric JWT key sets
  (`TOKEN_SIGNING_KEYS`).
- `packages/observability/infrastructure/redaction-paths.ts` — the shared redaction
  list used by the contextual logger, including secret-bearing config keys.

## Why fail-fast startup validation

A misconfigured secret caught at deploy time is an aborted rollout; the same
mistake caught in production is an incident.

Checking only that a variable is _present_ or meets a minimum _length_ is not
enough. Engineers routinely copy `.env.example` or a development fallback
string that happens to be 32+ characters long (for example,
`verixa-development-secret-key-at-least-32-chars-long`). `isPlaceholderSecret`
checks exact known placeholders, common template patterns (`<...>`, `YOUR_...`,
`CHANGE_ME...`, `TODO...`), and — when `NODE_ENV === "production"` —
repeated-character strings such as `"a".repeat(32)`.

What runs at startup today: `loadConfig` rejects a missing, short or placeholder
`SESSION_ACCESS_TOKEN_SECRET`, and the API container refuses to build in
production without that secret rather than falling back to the development one.

`loadSecrets` is the stricter check for deployment tooling and pre-flight
scripts. It also refuses the local default `DATABASE_URL` and `REDIS_URL` in
production, and collects every problem into a single `ConfigError` so an
operator fixes all missing or placeholder variables in one pass instead of
play-whack-a-mole across restarts. It is not called by `server.ts`: the
container smoke test starts the production image without `DATABASE_URL` and
`REDIS_URL` in its environment, so calling it there stops the API from
starting. Wiring it in means updating that smoke test in the same change.

### Error messages name the variable, never the value

When validation fails, the error reports `SESSION_ACCESS_TOKEN_SECRET: matches
a known placeholder`, never the offending string itself. A value that failed a
heuristic check may still be close to a real credential or accidentally pasted
from another environment.

### Rejected alternative: silent development fallbacks

An alternative is falling back to a hardcoded secret when an environment variable
is unset. We reject that because a missing variable in production would then
boot quietly with a key that lives in source control — turning a loud deploy
failure into a silent forgery vulnerability.

## Keeping secrets out of logs

Verixa applies two layers so neither a developer mistake nor a third-party
object dump writes credentials into structured logs:

1. **Before logging:** `redactConfigForLogging(config)` replaces all keys in
   `SECRET_CONFIG_KEYS` with `"[REDACTED]"`.
2. **At the logger boundary:** the redaction list in
   `packages/observability/infrastructure/redaction-paths.ts` redacts both generic
   credential fields (`password`, `token`, `secret`, `privateKey`,
   `clientSecret`, `apiKey`, `authorization`, cookies) and config variable names
   (`SESSION_ACCESS_TOKEN_SECRET`, `TOKEN_SIGNING_KEYS`, `DATABASE_URL`,
   `REDIS_URL`, `STELLAR_ANCHOR_SECRET_KEY`, `OTEL_EXPORTER_OTLP_HEADERS`) at
   top level and one level nested.

Relying solely on code review to prevent logging secrets fails the first time
someone logs `request` or `config` while debugging an outage. Redaction in the
shared logger catches those cases automatically and is tested in
`packages/observability/infrastructure/logger.spec.ts`.

## No secrets in source control

- Real `.env` files are gitignored.
- `.env.example` holds only obvious placeholder strings (which `loadSecrets`
  refuses to accept at runtime).
- CI runs secret scanning and dependency/malware checks on pull requests.
- Production secrets come from a dedicated secret manager (AWS Secrets Manager,
  GCP Secret Manager, HashiCorp Vault, or Doppler) injected via the runtime
  environment or a `SecretsSource` adapter — never committed to manifests.

## Secret classes and rotation procedures

Every secret class has a planned zero-downtime rotation path. Planned rotation
should never force an outage.

### 1. Database credentials (`DATABASE_URL`)

**Cadence:** Every 90 days (or immediately on suspected exposure).

1. Create a second Postgres role (`verixa_app_<date>`) with the same least-privilege
   grants as the active role (no superuser, no DDL in production).
2. Store the new `DATABASE_URL` in the secret manager.
3. Roll the API instances one by one so new pods connect with the new role
   while in-flight transactions on old pods complete.
4. Confirm in Postgres (`pg_stat_activity`) that zero active connections remain
   for the old role.
5. Revoke login (`ALTER ROLE <old> NOLOGIN`) and wait one full connection-timeout
   window before dropping the old role.

**Rejected alternative:** Updating the password of a single shared role in place.
Any pod that restarts slightly before the secret update fails to connect, and
existing pool reconnects immediately drop live traffic.

### 2. Asymmetric JWT signing keys (`TOKEN_SIGNING_KEYS`)

**Cadence:** Every 90 days (or immediately on suspected key compromise).

`loadSigningKeys` enforces the invariant that **exactly one** key in the set is
marked `current: true` and carries a `privateKey`; retired keys keep only their
`publicKey` so they can verify already-issued tokens without being able to mint
new ones.

1. Generate a new asymmetric key pair (for example `EdDSA` or `ES256`) with a
   unique `kid`.
2. Add the new key to `TOKEN_SIGNING_KEYS` with `current: true` and its
   `privateKey`, and **demote** the previous key to `current: false` while
   **removing** its `privateKey` (keeping only `publicKey`).
3. Deploy the updated key set across all API instances. New tokens are signed
   with the new key; existing tokens continue verifying against the old public
   key.
4. Wait until `max(accessTokenTTL)` has elapsed so no valid token signed by the
   retired key remains in circulation.
5. Remove the retired entry from `TOKEN_SIGNING_KEYS` and redeploy.

### 3. Session HMAC secret (`SESSION_ACCESS_TOKEN_SECRET`)

**Cadence:** Every 90–180 days (or immediately on suspected exposure).

Generate with `openssl rand -base64 48` (minimum 32 characters). Because a
symmetric HMAC secret has no `kid`-indexed key ring on its own:

- For **planned rotation** without invalidating active users, prefer migrating
  to `TOKEN_SIGNING_KEYS` (asymmetric, multi-key) above.
- If rotating the HMAC secret directly, update the secret manager and perform a
  rolling deploy. All previously signed access tokens fail verification immediately
  and clients transparently refresh (or re-authenticate if the secret exposure
  requires invalidating refresh tokens too via "log out everywhere").

### 4. API keys (machine clients)

**Cadence:** Every 90–180 days, or per customer/integration policy.

API keys are stored only as salted hashes at rest (never plaintext; see
`docs/security/api-key-authentication.md`).

1. Provision a new API key scoped to the same organization and permissions.
2. Update the machine client's secret store to send the new key and verify live
   traffic succeeds.
3. Monitor last-used timestamps to confirm the old key is idle.
4. Revoke the old key so it is immediately rejected.

### 5. Stellar anchor signing key (`STELLAR_ANCHOR_SECRET_KEY`)

Use `STELLAR_SIGNING_BACKEND=kms` in production so the signing key never enters
process memory. See `docs/security/stellar-key-management.md` for full KMS and
multisig rotation steps.

## Emergency compromise checklist

If a secret is suspected leaked (committed to git, logged, or exposed externally):

1. **Rotate immediately** — do not wait for the next release window. Removing a
   secret from git history does not un-leak it; assume any pushed commit was
   scraped.
2. **Revoke active trust** — revoke compromised API keys, remove compromised
   JWT public keys from `TOKEN_SIGNING_KEYS` (skip the normal grace period),
   rotate `DATABASE_URL` and immediately `ALTER ROLE ... NOLOGIN` + terminate
   existing sessions.
3. **Audit exposure** — search structured logs and audit events around the leak
   window for anomalous access.
4. **Prevent recurrence** — add the offending pattern to secret scanning or
   redaction paths if a gap allowed it through.

## Log redaction in detail

Scope: this page covers secrets in **log output**. How secrets are stored and rotated
elsewhere is covered in [token-storage.md](./token-storage.md),
[password-storage.md](./password-storage.md) and
[stellar-key-management.md](./stellar-key-management.md).

Implementation: `packages/observability/infrastructure/redaction-paths.ts`, applied by
`createContextualLogger` in `packages/observability/infrastructure/logger.ts`.

### Why the list grew with request context

The contextual logger attaches a correlation ID, trace ID, actor and route to every line. Those
identifiers are safe and are meant to be searched. But a per-request context is also the obvious
place for someone to stash "just this one header" or "the token we need downstream", and logging
the context then logs the secret. Every extension to what gets logged automatically needs a
redaction review in the same change; this list is where that review lands.

### What is redacted

Each field name is matched at the top level and at one and two levels of nesting, so
`{ token }`, `{ context: { token } }` and `{ req: { body: { token } } }` are all caught.

| Kind                | Names                                                                                                                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields              | `password`, `newPassword`, `currentPassword`, `token`, `accessToken`, `refreshToken`, `idToken`, `csrfToken`, `secret`, `clientSecret`, `apiKey`, `privateKey`, `authorization`, `cookie` |
| Headers (any depth) | `authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`, `x-csrf-token`                                                                               |

Header names are matched under `headers`, and under `req`, `res`, `request`, `response` and
`context` followed by `headers`, each also one level down.

**Deliberately not redacted:** `correlationId`, `traceId`, `actorId`, `route`. They are
identifiers, not credentials, and redacting them would defeat their purpose.

### Judgement calls

- **Over-redact rather than under-redact.** An unneeded `[REDACTED]` costs one confusing log
  line. A missed secret costs a leak that is replicated into backups and search indices.
- **A list cannot name what nobody thought of.** Redaction is a safety net. Do not log whole
  request or user objects on the theory that the list will catch it.
- **Rejected: redact by value pattern** (scanning for things that look like JWTs). It is slower on
  every log line, produces false positives on IDs, and still misses opaque tokens.

### Adding a secret

Add the field name to `SENSITIVE_FIELDS` (or the header to `SENSITIVE_HEADERS`) in
`redaction-paths.ts`, and add a case to `redaction-paths.spec.ts`. The spec logs through a real
logger and asserts on the serialized line, not on a fixture, because the failure that matters is
the secret appearing in output. For a one-off, pass `redact` to the logger instead.
