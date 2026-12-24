# Build Your Own Auth

A tutorial series that teaches authentication and authorization by reading, and
then rebuilding, the real code in this repository. Each module explains the
threat first, then the design decision that answers it, then links the Verixa
files and tests that implement it. The series is Verixa's flagship educational
deliverable: the repository is meant to be read as well as run.

## Why this is a sequence and not a list of links

The tutorials below were written phase by phase, as the code landed, and most
stand on their own. Read in isolation, each one quietly assumes you already
know something from an earlier one: the sessions guide assumes you accept that
the credential layer produces a trustworthy "who", the authorization guide
assumes you have that "who" at all, and the rate-limiting capstone assumes you
know which endpoints are worth protecting. The order below puts every
assumption before the module that depends on it, which is the main thing an
index can add over a directory listing.

The order is **identity, credentials, sessions, MFA, authorization (RBAC and
ABAC), rate limiting.** Each step answers a question the next one needs:

1. **Identity:** who is this, as data? (No security yet, only the model.)
2. **Credentials:** can they prove it? (A secret, stored so a leak is survivable.)
3. **Sessions:** how do we remember that they proved it, without asking again?
4. **MFA:** what if the secret alone is stolen?
5. **Authorization:** given a proven identity, what may they do?
6. **Rate limiting:** how do we stop anyone from asking the first five
   questions a million times?

Authorization comes after authentication on purpose: deciding what an actor may
do is meaningless until you can trust who the actor is. Rate limiting comes
last because it protects the surfaces the earlier modules built, so it only
makes sense once you have seen what is worth protecting.

## The curriculum

Time estimates are for a developer comfortable with TypeScript who reads the
linked code as they go; they are guides for planning, not measurements. "Module"
numbers match the numbered files in this folder. Where a module has no numbered
file yet, the row links the standalone document that covers the topic today.

| Step | Topic                                    | Read                                                                                                                                | Prerequisites                                       | Time   |
| ---- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------ |
| 0    | Identity                                 | [Building the Identity Context](../build-the-identity-context.md)                                                                   | Comfortable TypeScript; no prior security knowledge | 1.5 h  |
| 1    | Password hashing and storage             | [Module 1: Password Hashing](./01-password-hashing.md)                                                                              | Nothing beyond step 0's vocabulary                  | 45 min |
| 1b   | Credential flows: register, login, reset | [Building Secure Authentication](../build-secure-authentication.md)                                                                 | Module 1                                            | 2 h    |
| 2    | Sessions and tokens                      | [Building Production-Grade Session Management](../build-session-management.md)                                                      | Steps 1 and 1b                                      | 1 h    |
| 3    | Multi-factor authentication              | [MFA Design](../../../security/mfa-design.md) (design document; no numbered module yet)                                             | Step 2                                              | 1 h    |
| 4    | RBAC and ABAC authorization              | [Module 4: Authorization](./04-authorization.md)                                                                                    | Step 2                                              | 1 h    |
| 5    | Rate limiting (capstone)                 | [Module 5: Rate Limiting](./05-rate-limiting.md), then [Designing a Rate Limiter](../designing-a-rate-limiter.md) for the algorithm | Steps 1b and 4                                      | 1 h    |

Total: roughly 8 hours of reading and exercises, a long weekend afternoon each
for two days, or one evening a week for a month.

A note on the gaps, so nobody goes looking for files that are not there: the
numbered series currently has modules 1, 4 and 5. Steps 2 and 3 are covered by
the existing standalone tutorial and design document linked above rather than
by `02-` and `03-` files. They are listed here at their place in the learning
order so the sequence is complete, and they can be rewritten into the numbered
format without changing the order.

### What each step gives you

- **Step 0, identity.** Models users and organizations as validated value
  objects and aggregates (`packages/identity`, the reference layout for every
  other package). Do this first because every later module passes these types
  around, and it teaches the Clean Architecture layering the rest of the code
  follows.
- **Step 1, password hashing.** Why plaintext and fast hashes fail, what salts
  and memory-hardness each defend against, and how Verixa configures argon2id.
  It comes before everything else about credentials because every other
  decision, such as lockout, reset and error messages, assumes the stored
  secret is already sound.
- **Step 1b, credential flows.** Registration, login and password reset as use
  cases, including why the error is the same for a wrong password and an unknown
  account.
- **Step 2, sessions.** Short-lived access tokens, rotating refresh tokens,
  revocation and reuse detection, and the trade-off between stateful and
  stateless designs.
- **Step 3, MFA.** TOTP, WebAuthn, backup codes and step-up authentication: the
  second factor that limits the damage when a password is stolen anyway.
- **Step 4, authorization.** Why Verixa layers RBAC and ABAC instead of
  choosing one, and how decisions fail closed.
- **Step 5, rate limiting.** Which strategy protects which authentication
  surface, and why.

## Weekend project: build a small auth service

For newcomers who want to learn by building. This is a suggested path, not a
requirement, and it deliberately builds a toy rather than copying Verixa, because
the learning comes from meeting each problem yourself and then comparing your
answer with the repository's.

**Before you start (30 minutes):** clone the repository, run `pnpm install`,
and start a fresh empty TypeScript project next to it. You will write your own
code and use Verixa as the answer key.

**Saturday morning: users and passwords (about 3 hours).**
Read steps 0 and 1. In your project, model a `User` with a validated email, and
write a `hashPassword` / `verifyPassword` pair using argon2id. Do the module's
exercise first, then write your own tests: same password twice gives different
hashes; a wrong password fails; a garbage hash returns `false` instead of
throwing. Compare with
[`argon2-password-hasher.spec.ts`](../../../../packages/credentials/infrastructure/argon2-password-hasher.spec.ts).

**Saturday afternoon: register and log in (about 2 hours).**
Read step 1b. Add `register` and `login` over an in-memory store. Make the error
identical for "no such user" and "wrong password", and work out why the timing
should match too.

**Sunday morning: sessions (about 2 hours).**
Read step 2. Issue a short-lived access token and a refresh token on login, and
make logout revoke the refresh token.

**Sunday afternoon: permissions and a guard rail (about 2 hours).**
Read step 4 and add one `admin`-only action behind a role check that denies by
default. Then read step 5 and put a simple per-IP limit on `login`.

**By Sunday night** you have a service that hashes passwords properly, logs
people in, remembers them, restricts one action and slows down guessing. Skip
MFA (step 3) for the weekend; it is the natural next project and the module
that rewards having built the earlier ones yourself.

## Beyond the series

Once the six steps make sense, these deepen individual areas:
[Hardening a Web API](../hardening-a-web-api.md),
[Building a Tamper-Evident Audit Log](../build-tamper-evident-audit-log.md),
[Building an Identity Verification Workflow](../build-identity-verification.md)
and the security notes in [`docs/security/`](../../../security/README.md),
beginning with [password storage](../../../security/password-storage.md) and
[authentication flows](../../../security/authentication-flows.md).
