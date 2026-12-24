# CSRF Protection Policy

How Verixa defends cookie-authenticated browser sessions against cross-site
request forgery — and why token-authenticated clients are deliberately exempt.

Implementation: `apps/api/src/plugins/csrf.ts`, registered in
`apps/api/src/app.ts` and paired with the cookie attributes defined in
`packages/sessions/infrastructure/http/cookie-config.ts` (see
[secure-cookies.md](./secure-cookies.md)).

## Why CSRF is a cookie-specific problem

Cross-site request forgery exploits **ambient authority**: a browser
automatically attaches cookies matching the target host to requests initiated by
an attacker's page (`<form action="https://api.example.com/...">`, image tags,
or scripted navigations). The server cannot distinguish a user clicking a button
from a third-party site submitting a form on the user's behalf solely by reading
the session cookie.

The threat **does not apply** to explicit credential headers:

- `Authorization: Bearer <access-token>`
- `Authorization: ApiKey <key>`
- `X-API-Key: <key>`

Browsers never attach these headers automatically to cross-site requests, and
same-origin policy prevents an attacker's page from reading tokens held in
memory or setting custom headers without an explicit CORS allowlist entry. For
this reason, `registerCsrfProtection` exempts any request that carries an
`Authorization` or `X-API-Key` header — protecting browser sessions without
forcing machine clients, CLIs, or SDKs to perform a cookie handshake.

## How the defense works (double-submit cookie)

Verixa combines two independent layers (defense in depth):

1. **Browser-enforced:** `verixa_refresh` and `verixa_csrf` both carry
   `SameSite=Lax` and `Secure` (see [secure-cookies.md](./secure-cookies.md)).
2. **Application-enforced:** On every state-changing request (`POST`, `PUT`,
   `PATCH`, `DELETE`) carrying the `verixa_refresh` session cookie and no
   explicit credential header, `registerCsrfProtection` requires:
   - the `verixa_csrf` cookie to be present and non-empty,
   - the `x-csrf-token` request header to be present, and
   - the two values to match under constant-time comparison
     (`crypto.timingSafeEqual`).

Missing or mismatched tokens are rejected before any route handler runs with
HTTP `403` and the standard `FORBIDDEN` error envelope. The expected token is
never echoed back in the error response.

### Why `verixa_csrf` is not `HttpOnly`

A double-submit CSRF token is meant to be read by first-party JavaScript and
echoed in `x-csrf-token`. Marking it `HttpOnly` would break the mechanism. The
actual credential (`verixa_refresh`) stays `HttpOnly`, and the CSRF token
grants no authority on its own.

### Why constant-time comparison

Comparing tokens with `===` exits on the first differing byte. Even though the
double-submit value is not a secret from the same origin, using
`timingSafeEqual` removes a timing side channel at zero complexity cost.

## Rejected alternatives

- **Requiring CSRF tokens on Bearer / API-key requests:** Adds friction and a
  redundant cookie round-trip to clients that have no ambient cookie authority
  for an attacker to abuse.
- **Server-side synchronizer token store:** Requires storing and expiring a
  CSRF token per session in Redis or Postgres. Double-submit cookies match our
  existing `cookie-config.ts` design (`verixa_csrf`) while staying stateless.
- **Relying on `SameSite=Lax` alone:** `SameSite` is strong, but leaves the
  application with no independent check if a browser quirk, proxy rewrite, or
  subdomain misconfiguration weakens cookie scoping. Combining `SameSite=Lax`
  with double-submit verification ensures neither layer is a single point of
  failure.
