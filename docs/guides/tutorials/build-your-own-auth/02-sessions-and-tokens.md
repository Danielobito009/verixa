# Module 2: Sessions and Tokens from Scratch

Module 1's question was "who is this?". Once a password check succeeds you hold a harder problem: **how does the next request prove it comes from the same person, without asking for the password again?** Whatever you hand back after login becomes a bearer credential. Anyone who holds it _is_ the user until it stops working.

This module compares the two designs that cover almost every real system, stateful sessions and stateless JWTs. It then explains where Verixa landed (Phase 05, `packages/sessions`) and which attacks that choice defends against. It also states plainly which parts are not finished.

Companion documents: [`docs/security/token-design.md`](../../../security/token-design.md) (design notes), [`docs/security/threat-model-sessions.md`](../../../security/threat-model-sessions.md) (STRIDE), and [Building Production-Grade Session Management](../build-session-management.md) (the shorter walkthrough).

## The design space

### Option A: stateful sessions

On login the server creates a record (`session_id -> user, expiry, device`) and gives the client an opaque random ID. Every request presents the ID and the server looks it up.

- **Revocation is trivial.** Delete the row and the next request fails. "Log out everywhere" is one query.
- **The server sees every session.** You can list devices, enforce a concurrent-session limit and show "last active".
- **The cost is a lookup on every request.** The session store sits on the hot path of every authenticated call. If it is down, nobody is authenticated, and every service that checks sessions needs access to it.

### Option B: stateless JWTs

On login the server signs a small document (`{ user, expiry }`) and gives it to the client. Any holder of the verification key can check the signature and expiry without a database.

- **No lookup.** Verification is a hash computation. Other services can verify tokens without calling the auth service.
- **Revocation is the problem.** The token is valid because the signature is valid, and nothing you do afterwards changes the signature. A stolen token works until `exp`. "Log out" deletes the client's copy and does nothing to a copy somebody else holds.
- **Claims go stale.** Anything you put in the token (a role, a tenant) is frozen at issue time.

The second property is the one teams underestimate. A stateless token cannot be revoked by itself. Every system that needs revocation (and any system with a "log out" button does) adds back some server-side state. The real choice is how much state to add, and where.

### Option C (what most mature systems do): short access token plus stateful refresh token

Split the credential in two, each with the shape that suits its threat:

|             | Access token                      | Refresh token                          |
| ----------- | --------------------------------- | -------------------------------------- |
| Used        | Every request                     | Rarely: once per access-token lifetime |
| Verified by | Signature and expiry, no database | Hash lookup in the database            |
| Lifetime    | Minutes                           | Days to weeks                          |
| Revocation  | Deny-list, or wait for expiry     | Mark the row                           |
| If stolen   | Usable until it expires           | Detectable on reuse (see below)        |

The access token is cheap and disposable. The refresh token is expensive to check and easy to control, and it is presented so rarely that the lookup cost does not matter. Neither format would be right for the other's job: a database lookup on every request throws away the point of a JWT, and a stateless refresh token could never be revoked.

## What Verixa chose

Verixa takes Option C and adds a deny-list for the one gap it leaves: the minutes between a logout and the access token's expiry.

| Piece         | Choice                                                        | Where                                                             |
| ------------- | ------------------------------------------------------------- | ----------------------------------------------------------------- |
| Access token  | HS256 JWT, 15 minute default, claims `sessionId`, `userId`    | `packages/sessions/infrastructure/jwt-token-signer.ts`            |
| Refresh token | 256 random bits, stored only as a SHA-256 hash                | `packages/sessions/domain/entities/refresh-token.ts`              |
| Session       | A record holding no token material                            | `packages/sessions/domain/entities/session.ts`                    |
| Lifetimes     | Access 15 min, refresh 30 days, idle 7 days, absolute 30 days | `packages/sessions/domain/value-objects/session-expiry-policy.ts` |
| Revocation    | Redis deny-list keyed by session ID, TTL = access lifetime    | `packages/sessions/infrastructure/redis-revocation-list.ts`       |

A few of these deserve their reasoning.

**Why the session holds no secret.** The bearer value lives on the refresh token and only its hash is stored, so a database dump or a "list my devices" endpoint cannot leak a replayable credential. `RefreshToken.issue` returns the raw value exactly once, alongside the entity.

**Why 256 random bits, not a UUID.** An identifier needs to be unique. A bearer credential needs to be unguessable. The two requirements differ, so the code uses `randomBytes(32)` rather than `randomUUID()`.

**Why three clocks.** The idle timeout ends abandoned sessions. The absolute lifetime ends sessions that are used constantly, so a stolen refresh chain cannot be kept alive forever by rotating it. The access TTL bounds a leaked token. `SessionExpiryPolicy.create` refuses an access TTL longer than the refresh TTL, because that configuration is never what anyone meant.

**Why HS256 and not RS256.** This is a judgement call you should make for yourself. RS256 lets other services verify tokens without being able to mint them, and it makes key rotation cleaner. HS256 is simpler and has no JWT library dependency, because `JwtTokenSigner` uses `node:crypto` directly and supports one algorithm, which removes `alg: none` and algorithm-confusion bugs by construction. Today only the API verifies tokens, so the simpler option won. The moment a second service needs to verify tokens, this decision should be revisited, because every verifier of an HS256 token can also forge one. (Some older Verixa documents describe RS256 with a `kid` header; the code is the source of truth and signs HS256 with no `kid`.)

**Why claims are minimal.** The token carries only who and which session. Roles and permissions are looked up per request by the authorization layer, so a permission change takes effect immediately instead of when the token is next refreshed.

## The lifecycle

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant DB as Session store (Postgres)
    participant R as Deny-list (Redis)

    C->>A: POST /auth/login (email, password)
    A->>DB: save Session + hash(refresh token 1)
    A-->>C: access token (15 min) + refresh token 1 + cookies

    C->>A: GET /auth/sessions (Bearer access token)
    A->>A: verify signature + expiry
    A-->>C: 200

    Note over C,A: access token expires
    C->>A: POST /auth/refresh (refresh token 1)
    A->>DB: token 1 found, unused -> mark used, save token 2
    A-->>C: new access token + refresh token 2

    Note over C,A: attacker replays refresh token 1
    C->>A: POST /auth/refresh (refresh token 1)
    A->>DB: token 1 already used -> revoke session
    A->>R: revoke(sessionId, now + access TTL)
    A-->>C: 401 (same error as any other failure)

    C->>A: POST /auth/logout
    A->>DB: session.revokedAt = now
    A->>R: revoke(sessionId, until)
```

The code for each arrow:

- **Login.** `IssueSession` opens a `Session`, issues the first refresh token and signs the access token. The route in `apps/api/src/routes/auth.ts` sets the refresh cookie scoped to `/auth/refresh`.
- **Refresh.** `RefreshAccessToken` hashes the presented token, loads it, and either rotates or rejects.
- **Logout.** `Logout` revokes the session and writes the deny-list entry. `LogoutEverywhere` does the same for every active session of a user, and password reset reaches it through credentials' `SessionRevoker`.

## Three attacks, and what each design decision buys

### Session fixation

**The attack.** The attacker obtains a valid-looking session identifier (by setting a cookie, or planting an ID in a link), lures the victim into logging in with it, and then uses the same identifier, which the server has now upgraded to "authenticated".

**Why it works.** The server keeps a pre-login session and promotes it on login, so the identifier the attacker knows becomes privileged.

**Verixa's defence is structural.** There is no pre-login session to promote. `Session.open` is called only after authentication succeeds, and it generates a fresh ID. Nothing the client sends before login can become the session identifier. If you build a system that does keep anonymous sessions (a shopping cart, say), the rule is: always issue a new identifier at the privilege boundary and invalidate the old one. Having no anonymous session is the strongest version of that rule.

### Token replay

**The attack.** The attacker copies a valid credential (from a log, a proxy, malware, or an XSS payload) and presents it from elsewhere.

There are two credentials, so two answers:

- **Access token.** Replay is possible by design until expiry. Verixa limits the damage by keeping the default TTL at 15 minutes (see [token-storage.md](../../../security/token-storage.md) for where clients should keep it). This is a risk you accept, not one you remove.
- **Refresh token.** Replay is the case rotation exists for. Every successful refresh marks the presented token used and issues a new one, and used tokens are kept, not deleted. If a used token shows up again, two parties hold copies of the same chain, and the server cannot tell which one is the attacker. So it revokes the whole session (`Session.revokeDueToRefreshTokenReuse`) and writes a deny-list entry. The legitimate user is signed out and logs in again; the attacker's chain is dead too.

The refresh token's cookie is `HttpOnly`, `SameSite=Lax`, and scoped to `Path=/auth/refresh` (see `cookie-config.ts`). It is not sent to any other route, which limits exposure but is not an XSS defence on its own.

Every refresh failure returns the same `AuthenticationError`, whether the token was unknown, expired, reused or belonged to a revoked session. Distinguishing them would tell an attacker which stolen tokens are still worth trying. This is the same reasoning as login's uniform failure in [authentication-flows.md](../../../security/authentication-flows.md). The refresh path is also rate limited and records failures.

### Revocation-list tradeoffs

An access token is valid for 15 minutes after logout unless something remembers that it should not be. The deny-list is that something, and its design choices are the interesting part:

- **Key by session, not by token.** Every access token carries its `sessionId`, so one entry kills every token the session has issued. Keying by token would require remembering each token you ever signed.
- **TTL equals the access lifetime.** After 15 minutes the token is dead anyway, so the entry can disappear. Redis expires it without a cleanup job, and memory stays proportional to recent logouts rather than to all users.
- **Fail closed.** `RedisRevocationList.isRevoked` returns `true` when Redis is unreachable. An outage becomes a loud, recoverable "everyone must sign in again". The alternative, silently accepting revoked tokens during an outage, is exactly when an attacker would want to be revoked-but-valid.
- **Fail loudly on write.** `revoke` lets errors propagate, so a logout never reports success for a revocation that did not persist.
- **Order matters.** `LogoutEverywhere` writes the deny-list entries _before_ it updates the database. A token must never be valid after anyone could have learned the session was revoked.
- **Idempotent and uninformative.** `Logout` succeeds for an unknown session. Returning "not found" would let a caller probe which session IDs exist.

What you pay for the list is that verification stops being fully stateless: every request now needs a Redis read. If that is unacceptable, the alternative is to drop the list and accept that revocation takes effect at the next expiry, which means a shorter access TTL and more refresh traffic. Verixa chose the list because logout that does not log out is a bug users can see.

## Known gap: the deny-list is written but not yet read

Be careful here. The write side exists and is tested: logout, logout-everywhere, eviction and reuse detection all call `RevocationList.revoke`. But at the time of writing, no production code path calls `RevocationList.isRevoked`. The API's session routes verify the bearer token through `JwtTokenSigner.verify`, which checks signature and expiry only (`authenticatedUserId` in `apps/api/src/routes/auth.ts`). So today a revoked session's access token still works until it expires. The refresh half of the design (rotation, reuse detection, session revocation) is fully effective, because refresh checks the database.

This is a useful lesson in itself: **a revocation list is only half a feature**. The check belongs wherever a token is accepted, and it is easy to ship the half that writes. If you are building this yourself, add a test that logs out and then presents the old access token to a protected route. That is the test that would have caught this.

## Build it yourself: a checklist

1. Issue session identifiers and refresh tokens from a CSPRNG with at least 128 bits (Verixa uses 256), and store only a hash.
2. Create the session after authentication, never before, so fixation has nothing to attack.
3. Pick a short access TTL and decide in writing whether you accept the replay window or pay for a deny-list.
4. Rotate refresh tokens on every use and keep the used ones, so reuse is detectable.
5. On reuse, revoke the whole session.
6. Give failure paths a single indistinguishable response.
7. Add an absolute lifetime as well as an idle timeout.
8. Test revocation end to end: the old access token must be rejected at a protected route, not only marked revoked in a store.

## Where to read the real code and tests

| Behaviour                                   | Implementation                                            | Tests                                                    |
| ------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------- |
| Issuing a session, concurrent-session limit | `application/use-cases/issue-session.ts`                  | `application/use-cases/issue-session.spec.ts`            |
| Rotation and reuse detection                | `application/use-cases/refresh-access-token.ts`           | `refresh-access-token.spec.ts` ("reuse detection" block) |
| Logout and logout everywhere                | `application/use-cases/logout.ts`, `logout-everywhere.ts` | `logout.spec.ts`, `logout-everywhere.spec.ts`            |
| Refresh token hashing and redemption        | `domain/entities/refresh-token.ts`                        | `domain/entities/refresh-token.spec.ts`                  |
| Expiry policy and idle/absolute timeouts    | `domain/value-objects/session-expiry-policy.ts`           | `session-expiry-policy.spec.ts`                          |
| Access token signing and verification       | `infrastructure/jwt-token-signer.ts`                      | `infrastructure/jwt-token-signer.spec.ts`                |
| Deny-list and fail-closed behaviour         | `infrastructure/redis-revocation-list.ts`                 | `redis-revocation-list.spec.ts`                          |
| Cookie attributes                           | `infrastructure/http/cookie-config.ts`                    | `infrastructure/http/cookie-config.spec.ts`              |

All paths are relative to `packages/sessions/`.

## Next

The credential side is covered in [Building Secure Authentication](../build-secure-authentication.md). Module 4, [Authorization](./04-authorization.md), uses the `userId` this module's tokens carry to decide what the caller may do.
