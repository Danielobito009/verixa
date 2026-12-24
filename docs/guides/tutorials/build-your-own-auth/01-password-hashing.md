# Module 1: Password Hashing and Storage from Scratch

Every later module in this series assumes the reasoning in this one. A session
token, an MFA code or an authorization rule only matters if the account behind
it was protected in the first place, and the first thing an attacker who steals
your database goes for is the password column. This module explains what you
should store there, why the obvious answers are wrong, and walks through the
code Verixa actually runs.

**Prerequisites:** none beyond reading TypeScript. **Time:** about 45 minutes,
including the exercise.

## The goal: make a stolen database expensive to use

Assume the database leaks. Not "might", will: through a backup left in a
bucket, an injection bug, a former employee. The question this module answers
is what the attacker can do with the password column _after_ that happens. The
design goal is not to make cracking impossible, which no scheme can promise,
but to make each guess cost enough that cracking a whole user table stops being
worth it.

## Three wrong answers, in order of how often they ship

### 1. Plaintext (or reversible encryption)

Storing the password lets anyone who reads the table log in as everyone, and,
because people reuse passwords, log in to their email and bank too. Encryption
does not fix this: the decryption key has to live next to the application, so
whoever gets the database through a code or infrastructure flaw tends to get
the key as well. The server never needs to know your password, only whether a
candidate matches it, so there is nothing to decrypt and no reason to keep a
reversible form.

### 2. A fast hash (MD5, SHA-1, SHA-256)

A hash is one-way, which looks like the right property. The trouble is that
these functions were designed to be fast, because their job is to checksum
files and sign messages. Fast is the opposite of what a password hash needs.
Run the exercise below and you will see a single CPU core in Node.js do on the
order of half a million SHA-256 hashes a second; dedicated cracking software on
a modern GPU is faster by several orders of magnitude. An attacker does not
reverse the hash, they guess: hash a candidate, compare it to the stolen value,
repeat. Human-chosen passwords are drawn from a tiny part of the possible
space (common words, names, years, keyboard walks), so a fast hash lets them
try that part exhaustively.

### 3. A fast hash plus a salt

Salting is necessary, and Verixa does it, but it solves a different problem.

**Rainbow tables** are precomputed lookups: do the hashing work once for
billions of likely passwords, store `hash → password`, and every stolen
database after that is cracked by lookup instead of computation. A **salt** is
a random value, unique per password, mixed in before hashing. It makes a
precomputed table useless, since the table would have to be rebuilt for every
possible salt. It also means two users with the same password get different
hashes, so an attacker cannot spot shared passwords or crack many accounts with
one guess.

What a salt does not do is slow down guessing. Against one account, the
attacker already knows the salt (it is stored beside the hash) and simply
includes it in each guess. Salted SHA-256 is immune to rainbow tables and still
falls to GPU brute force. That is why Verixa's own guide says to reject any PR
that hashes a password with a general-purpose hash, "salted or not"
([password-storage.md](../../../security/password-storage.md)).

## The right answer: slow, memory-hard, salted

A password hashing function is deliberately expensive in two ways.

**Slow (a work factor).** The function repeats its inner work many times, so
each guess costs a fixed amount, tunable upward as hardware improves. A login
that takes 80 ms is unnoticeable to a user and, multiplied by billions of
guesses, ruinous for an attacker. This is the property PBKDF2 and bcrypt rely
on. It is not enough on its own, because a GPU can run thousands of these
computations in parallel.

**Memory-hard.** Each guess must also fill and repeatedly read a block of RAM
before it can produce an answer. That is what defeats GPU and ASIC cracking. A
GPU gets its speed from thousands of small cores, but those cores share limited
memory and memory bandwidth. If one guess needs 19 MiB, a card with a few tens
of GiB can hold only a few thousand guesses in flight at once, and the memory
traffic, not the arithmetic, becomes the bottleneck. A function that needs only
a few KiB of state (SHA-256, or PBKDF2 over it) lets the attacker pack
enormous numbers of guesses side by side. Memory-hardness removes the cheap
parallelism advantage that specialised hardware gives.

Put together: **salting defeats rainbow tables, slowness raises the price of
each guess, and memory-hardness stops the attacker from buying that price down
with GPUs.** Remove any one and a different attack comes back.

## Why argon2id

Verixa uses **argon2id** (RFC 9106's recommended default, winner of the
Password Hashing Competition). It runs the first half of its first pass in the
data-independent argon2i style, which resists side-channel leaks, and the rest
in argon2d style, which resists time-memory trade-offs. Rejected alternatives,
with the reasons:

- **bcrypt.** Not broken, and still defensible in an existing system. But its
  working set is fixed at roughly 4 KiB of state per hash, so the one
  parameter that matters most against GPUs cannot be raised, and it silently
  truncates input at 72 bytes, turning a long passphrase into a shorter one.
- **PBKDF2.** Slow but not memory-hard, so GPUs run it at close to full speed.
  It stays on the list mainly where FIPS compliance requires it.
- **scrypt.** Memory-hard and fine. argon2id is the newer design that
  addressed scrypt's trade-offs, and has the clearer tuning story.

The choice among the memory-hard options is a detail. Using a fast hash is the
failure.

## Verixa's implementation, line by line

The worked example is
[`packages/credentials/infrastructure/argon2-password-hasher.ts`](../../../../packages/credentials/infrastructure/argon2-password-hasher.ts),
tested by
[`argon2-password-hasher.spec.ts`](../../../../packages/credentials/infrastructure/argon2-password-hasher.spec.ts).
It implements the
[`PasswordHasher` port](../../../../packages/credentials/application/ports/password-hasher.ts),
so the use cases ([authenticate](../../../../packages/credentials/application/use-cases/authenticate-with-password.ts),
[change password](../../../../packages/credentials/application/use-cases/change-password.ts))
depend on three methods, `hash`, `verify` and `needsRehash`, and never on
argon2. Replacing the algorithm later is an adapter change.

### Choosing the parameters

```ts
export const DEFAULT_ARGON2_PARAMETERS: Argon2Parameters = {
  memoryCost: 19_456, // KiB: 19 MiB per hash
  timeCost: 2, // passes over that memory
  parallelism: 1, // lanes
};
```

These are OWASP's minimum recommendation for argon2id, and Verixa treats them
as a floor. How to think about each knob:

| Parameter     | What it buys                                          | The cost you pay                            |
| ------------- | ----------------------------------------------------- | ------------------------------------------- |
| `memoryCost`  | The main defence against GPUs and ASICs               | RAM per _concurrent_ login on your server   |
| `timeCost`    | More passes over memory; raises cost without more RAM | Latency on every login                      |
| `parallelism` | Lets one hash use several cores                       | Throughput under load; adds little strength |

Memory is the lever that matters, so raise it first, until one hash takes as
long as your latency budget allows (commonly 50 to 250 ms on a login path). Two
traps on the other side: memory is per concurrent hash, so 100 simultaneous
logins at 19 MiB need roughly 1.9 GiB, and raising it without checking peak
concurrency turns a login spike into an out-of-memory kill; and a 500 ms hash
is 500 ms of waiting for every user. The constructor also refuses obviously
weak values (`memoryCost` under 8 KiB and so on), because a hasher quietly
running at 1 KiB looks identical to a correct one until the database leaks.

### Salting is not a decision

```ts
async hash(plaintext: string): Promise<string> {
  return hash(plaintext, this.options);
}
```

There is no salt argument. The library draws a fresh salt from a CSPRNG on
every call and embeds it in the output. We rejected exposing a salt parameter:
the only thing a caller can do with it is get it wrong (reuse one, derive one
from the username), so the safe design is to not offer the choice. The spec
asserts the consequence directly: hashing the same password twice produces
two different strings, and both verify.

### The stored string describes itself

```
$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
```

This PHC string carries the algorithm, version, parameters and salt with the
digest. We store it whole instead of keeping a bare digest and the parameters
in configuration, because then every future parameter increase would be a
forced password reset for every user. With a self-describing hash, an old
record stays verifiable under the parameters it was made with, years after the
defaults move. The spec checks the prefix.

### Verification fails closed

```ts
async verify(plaintext: string, encodedHash: string): Promise<boolean> {
  try {
    return await verify(encodedHash, plaintext, this.options);
  } catch {
    return false;
  }
}
```

A malformed or unrecognised hash (for example one imported from a legacy bcrypt
system) returns `false` instead of throwing. Throwing pushes callers into a
`catch` block, where the easiest mistake is to treat "I could not check" as "I
checked and it was fine". The spec covers garbage input, an empty string and a
bcrypt-format hash.

### Upgrading old hashes without a password reset

Parameters must rise over time, but a stored hash cannot be recomputed because
the plaintext is gone. The one moment the plaintext exists is a successful
login, so `needsRehash` tells the login flow whether the stored hash is weaker
than the current settings, and if so the flow re-hashes and saves. Users
upgrade silently as they sign in. One subtle rule: `needsRehash` only reports
**weaker** hashes. If an operator lowers a parameter to shed load, comparing
for "different" would rehash every password _down_ at next login, degrading the
whole system while looking like routine maintenance. The spec has a test named
for exactly this case ("is false when the stored hash is STRONGER than current
parameters").

### Things Verixa deliberately does not do (yet)

- **Pepper.** A server-side secret mixed in before hashing, ideally held in a
  KMS, so a database-only leak yields hashes that cannot be attacked at all.
  Not implemented, on purpose: rotating a pepper means re-hashing every
  password (again, only possible at login), and a "pepper" in an environment
  variable beside the database URL protects against nothing, since an attacker
  who reads one reads the other. The `PasswordHasher` port is the place to add
  one when there is a real KMS.
- **Password length limits that truncate.** The policy in
  [`raw-password.ts`](../../../../packages/credentials/domain/value-objects/raw-password.ts)
  rejects passwords over 256 characters rather than silently shortening them,
  and follows NIST SP 800-63B: length over composition rules, no forced
  rotation.

## Exercise: hash and verify a password locally

This runs against the real adapter. From the repository root, after
`pnpm install`, create `exercise-hashing.mts` (the `.mts` extension lets you use
top-level `await`; delete the file afterwards, it is not part of the repo):

```ts
import { createHash } from "node:crypto";

import {
  Argon2PasswordHasher,
  DEFAULT_ARGON2_PARAMETERS,
} from "./packages/credentials/infrastructure/argon2-password-hasher.js";

// Part 1: how fast is a "fast" hash?
const guesses = 1_000_000;
let started = performance.now();
for (let i = 0; i < guesses; i += 1) createHash("sha256").update(`guess-${i}`).digest("hex");
const sha256Seconds = (performance.now() - started) / 1000;
console.log(`SHA-256: ${guesses.toLocaleString()} guesses in ${sha256Seconds.toFixed(2)}s`);

// Part 2: the same job under Verixa's real adapter.
const hasher = new Argon2PasswordHasher(DEFAULT_ARGON2_PARAMETERS);
started = performance.now();
const encoded = await hasher.hash("correct horse battery staple");
console.log(`argon2id: one hash in ${(performance.now() - started).toFixed(0)}ms`);
console.log(encoded);
console.log("right password:", await hasher.verify("correct horse battery staple", encoded));
console.log("wrong password:", await hasher.verify("Correct horse battery staple", encoded));
console.log(
  "same input, new salt:",
  (await hasher.hash("correct horse battery staple")) !== encoded,
);
```

```bash
pnpm exec tsx exercise-hashing.mts
```

On the machine this tutorial was written on, the output was:

```text
SHA-256: 1,000,000 guesses in 1.91s
argon2id: one hash in 77ms
$argon2id$v=19$m=19456,t=2,p=1$5lYsb4J3ofL6StIXjoXUQA$mrkt5FE1hfphH2dtsXmZ5urkdSOGz0OtjoIndOWrOuQ
right password: true
wrong password: false
same input, new salt: true
```

Your timings will differ; the ratio is the lesson. One SHA-256 guess cost about
2 microseconds and one argon2id guess about 77 milliseconds, roughly 40,000
times more per guess here, and the argon2id guess also holds 19 MiB for the
duration, which is the part a GPU cannot parallelise away.

Things to try, in order:

1. Change `memoryCost` to `64` and `timeCost` to `1`, as the test suite does for
   speed, and watch the time collapse. Cheap parameters are fast and weak, which
   is exactly why the tests say they use them only for speed.
2. Hash the same password twice and compare the strings. Different salt,
   different output, both verify.
3. Change one character of the password and call `verify`. It returns `false`.
4. Create a hasher with stronger parameters than the one that made a hash and
   call `needsRehash` on that hash; then swap the two and confirm it returns
   `false`.
5. Run the real test file:
   `pnpm --filter @verixa/credentials exec vitest run infrastructure/argon2-password-hasher.spec.ts`.

## What to take away

- Store the output of a slow, memory-hard, salted password hash, in a format
  that describes its own parameters.
- A salt stops precomputation and shared-password spotting; only cost
  parameters slow down guessing, and only memory-hardness stops GPUs buying
  that cost back.
- Treat the parameters as a floor, tune memory against concurrency and latency,
  and upgrade hashes at login, never downwards.
- Make the unsafe choices unavailable in the API (no caller-supplied salt) and
  make unusable input fail closed.

**Next:** the credential flows that call this hasher, covered in
[Building Secure Authentication](../build-secure-authentication.md), and the
[series index](./README.md).
