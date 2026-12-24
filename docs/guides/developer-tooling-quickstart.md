# Developer tooling quickstart

One path from `git clone` to an authenticated call made through the SDK, with the seed data and the Postman collection along the way. It strings together pages that already exist, so each step says _why_ it is there and links to the page that goes deeper.

This guide is deliberately honest about what does not exist yet. Where a tool in the roadmap has not landed, the step says so and shows the working alternative, because a guide that describes a command which fails teaches newcomers to distrust every other command in it.

| You want                    | Step                                          |
| --------------------------- | --------------------------------------------- |
| A running local API         | [1. Install and start](#1-install-and-start)  |
| Sample data                 | [2. Seed the database](#2-seed-the-database)  |
| A token                     | [3. Authenticate](#3-authenticate)            |
| To explore the API visually | [4. Postman](#4-explore-with-postman)         |
| To call it from code        | [5. First SDK call](#5-make-a-first-sdk-call) |
| The command line            | [6. The CLI](#6-the-cli-not-built-yet)        |

## Prerequisites

- Node.js 22.13 or newer (the root `package.json` `engines` field says `>=24`, so prefer 24 if pnpm warns)
- pnpm 11 (`corepack enable` picks the pinned version)
- Docker with Compose, for Postgres and Redis

The shorter [Quickstart](./quickstart.md) covers steps 1 and 3 in five minutes and is exercised in CI by `scripts/quickstart-smoke.sh`. This guide goes further, and the part after the first login is _not_ covered by that smoke test. See [What has been verified](#what-has-been-verified).

## 1. Install and start

```bash
git clone https://github.com/<your-username>/verixa.git
cd verixa
pnpm install
docker compose up -d postgres redis
pnpm db:wait
export DATABASE_URL="postgres://verixa:verixa@localhost:5432/verixa"
pnpm db:migrate:deploy
export SESSION_ACCESS_TOKEN_SECRET="$(openssl rand -hex 32)"
pnpm dev
```

Leave `pnpm dev` running and use a second terminal for everything below.

Why it is shaped this way:

- **`pnpm install` first.** It also generates the Prisma client. Skipping it shows up later as a missing `@prisma/client`, which looks like a code bug and is not.
- **Postgres and Redis, not only Postgres.** The quickstart starts only Postgres. This guide adds Redis because the session deny-list, rate limiting and brute-force counters share it. Without `REDIS_URL` the API quietly falls back to in-memory adapters, which is convenient for tests and wrong for checking how the real system behaves. If you only want a smoke test, the Postgres-only quickstart is enough.
- **`db:migrate:deploy`, not `db:migrate`.** `deploy` applies the committed migrations without prompting and never generates new ones. `db:migrate` (`prisma migrate dev`) is for when you are changing the schema, and it can create a migration you did not intend.
- **You export the secret yourself.** Nothing reads a `.env` file in this flow. The secret has no safe default to ship in a public repository, so generating one is the point rather than an inconvenience. Do not reuse the value anywhere real.

If you prefer a `.env` file, [Local development](./local-development.md) describes that route and its troubleshooting table. Pick one route and stay on it; mixing the two is the commonest source of "it works in one terminal" confusion.

Check it is up:

```bash
curl -s http://localhost:3000/health
```

## 2. Seed the database

```bash
pnpm --filter @verixa/database run db:seed
```

The seed script (`packages/database/prisma/seed.ts`) upserts a fixed set of fake organizations and users such as `alice@example.com`. Running it twice is safe because each record is written under a fixed ID.

**Seeded users cannot log in.** That is deliberate. The seed contains no password hashes, so there is no well-known credential sitting in a public repository that someone might leave enabled on a real deployment. The seed gives you data to _read_ (users, roles, organizations). To get something you can _authenticate as_, you register your own account in the next step.

The alternative we rejected was seeding a user with a documented password. It would save one command, and it would also put a working credential in the repository history permanently.

## 3. Authenticate

Register an account, then log in:

```bash
curl -s -X POST http://localhost:3000/auth/register \
  -H 'content-type: application/json' \
  -d '{"email":"dev@example.com","displayName":"Dev","password":"correct horse battery staple"}'

curl -s -X POST http://localhost:3000/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"dev@example.com","password":"correct horse battery staple"}'
```

Passwords need at least 12 characters. Registering the same email twice answers `409`.

When sessions are enabled the login response includes `sessionId`, `accessToken` and `refreshToken` alongside the user, and sets the refresh cookie. Copy the access token into your shell:

```bash
export VERIXA_ACCESS_TOKEN="<paste accessToken here>"

curl -s http://localhost:3000/auth/sessions \
  -H "authorization: Bearer $VERIXA_ACCESS_TOKEN"
```

A `200` with your one active session means the token works. A `401` with `AUTHENTICATION_FAILED` means it is missing, malformed or expired; access tokens last 15 minutes, so a stale shell is the usual cause.

Why bearer tokens rather than the cookie here: the cookie carries the _refresh_ token, scoped to `/auth/refresh` so browsers do not send it anywhere else. Command-line tools and SDK scripts authenticate with the short-lived access token instead. [Sessions and tokens from scratch](./tutorials/build-your-own-auth/02-sessions-and-tokens.md) explains why the credential is split in two.

## 4. Explore with Postman

The collection is generated from the OpenAPI contract rather than maintained by hand, so it cannot disagree with the API. It is not committed; you build it:

```bash
pnpm postman:generate
```

This writes three files to `docs/api/`: the collection and the local and staging environments. Import the collection and the `Verixa Local` environment into Postman, then set the environment's `bearerToken` variable to the access token from step 3. The collection uses collection-level bearer auth with `{{bearerToken}}`, so every request inherits it.

Details and the reasoning behind generating rather than hand-writing are in [docs/api/README.md](../api/README.md). The live document is also served at `http://localhost:3000/docs/openapi.json`, and Swagger UI at `/docs` in non-production environments, if you would rather not install Postman.

## 5. Make a first SDK call

`@verixa/sdk` is a workspace package (it is marked `private`; it is not published to npm yet), so you use it from inside the repository. The client has no login helper yet: you authenticate by passing the bearer header, which is exactly what the earlier steps produced.

Create `packages/sdk/first-call.ts` (do not commit it):

```ts
import { VerixaClient } from "./index.js";

const client = new VerixaClient({
  baseUrl: "http://localhost:3000",
  headers: { Authorization: `Bearer ${process.env["VERIXA_ACCESS_TOKEN"]}` },
});

console.log(await client.get("/auth/sessions"));
```

Run it from the SDK package:

```bash
cd packages/sdk
node --import tsx first-call.ts
```

You should see the same `sessions` payload that `curl` returned. If you get an `AuthError`, the token expired; log in again.

Why `client.get` instead of a typed resource method: the generic `get`/`request` methods work for every route today, whereas typed resource clients exist only for audit queries and the identity user list, and the identity route is not served by the API yet. Failures arrive as typed errors (`AuthError`, `RateLimitError` and so on), so you branch on the class rather than parsing status codes. The [SDK quickstart](./sdk-quickstart.md) covers pagination, filters, retries and generated types.

## 6. The CLI (not built yet)

The roadmap includes an admin/local-dev CLI, and the other guides in this phase refer to it. **There is no CLI in the repository yet.** There is no `apps/cli`, and no command to run. Nothing in this guide depends on it, and every capability above is reachable with `curl`, `pnpm` scripts and the SDK.

When it lands, this section should replace steps 2 and 3 with the CLI equivalents and keep the `curl` versions as the underlying contract. The reason to keep them: the CLI is a convenience over the HTTP API, and when the CLI misbehaves, `curl` is how you tell whether the fault is in the CLI or the API.

## What has been verified

Be careful reading this guide as proof. The steps were checked as follows:

- The commands for step 1 are the ones `scripts/quickstart-smoke.sh` runs in CI.
- The seed script, the Postman generator and the SDK client were read in the source for this guide. The SDK snippet was run against a stubbed `fetch` to confirm the import path and the run command.
- A full dry run from a clean machine, with Docker, a real login and the SDK call against the live API, was **not** performed when this page was written, because the author's machine had no Docker. The issue's acceptance criterion asks for a new-contributor dry run, and that still needs to be done by someone who has Docker. If you follow this guide and a step fails, please open an issue and name the step: that report is the dry run.

## Troubleshooting

- **`401` on `/auth/sessions`.** The access token expired (15 minutes) or was pasted with a trailing newline. Log in again.
- **Login works but the response has no `accessToken`.** Sessions did not initialize. Check the API log for the cause, and confirm `SESSION_ACCESS_TOKEN_SECRET` is at least 32 characters.
- **`EADDRINUSE` on 3000, 5432 or 6379.** Another service holds the port. [Local development](./local-development.md#7-troubleshooting) lists the fix for each.
- **`postman:generate` fails on import.** Run `pnpm install` first; the generator is a workspace script that needs the installed dependencies.

## Where to go next

- [Sessions and tokens from scratch](./tutorials/build-your-own-auth/02-sessions-and-tokens.md) for what the access and refresh tokens are doing.
- [Testing the platform](./tutorials/testing-the-platform.md) before your first change.
- [CONTRIBUTING.md](../../CONTRIBUTING.md) for the workflow and the checks CI enforces.
