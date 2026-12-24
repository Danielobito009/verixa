# Building on Verixa: an external integration with the SDK and a plugin

Most of this documentation explains how Verixa is built. This tutorial is for the other side: you run Verixa, and you want to build something _next to it_ without forking it. You will build a small integration that reads a user's audit trail through the SDK and posts a digest of their failed actions to Slack through the example notification plugin.

It is deliberately small. The point is to show which extension seams exist, which one to reach for, and where the edges are today.

## What you will build

```
 your script (separate process)
   │  @verixa/sdk  ──HTTP──▶  GET /v1/audit?actorId=…   (Verixa API)
   │
   └─ Slack channel plugin ──HTTP──▶  Slack incoming webhook
```

Nothing here edits a Verixa package. That is the property worth protecting: the integration depends only on Verixa's published surface (the HTTP API, the SDK's exports) and on one reference plugin.

## Which seam for which job

Verixa gives outside code three ways in. Choosing the wrong one is the commonest early mistake.

| You want to…                                         | Use                                | Why                                                                          |
| ---------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------- |
| Read or write platform data from another process     | The SDK (`@verixa/sdk`) over HTTP  | It is the same contract every client gets, so you cannot depend on internals |
| React to something happening, inside the API process | A plugin / domain-event subscriber | Events arrive as they happen, with no polling                                |
| Run an admin or local-dev task from a terminal       | The CLI                            | **Not built yet.** See [What is missing](#what-is-missing-today)             |

The two you use here are different on purpose. The SDK runs _out of process_ and pulls. A plugin runs _inside_ the host and is pushed to. A digest of last week's failures is naturally a pull. "Tell Slack the moment someone registers" is a push, and the example plugin does exactly that. This tutorial uses the plugin's `send` function directly as a delivery adapter, which is the part of it that is useful from outside the host.

## Step 1: read the audit trail with the SDK

```ts
import { VerixaClient, auditFilters } from "@verixa/sdk";

const client = new VerixaClient({
  baseUrl: "http://localhost:3000",
  headers: { Authorization: `Bearer ${process.env["VERIXA_ACCESS_TOKEN"]}` },
});

const filter = auditFilters().actorId("usr_1").build();

for await (const event of client.audit.queryEvents({ filter })) {
  console.log(event.occurredAt, event.action);
}
```

Three things are happening that you did not have to write:

- **Pagination.** `queryEvents` is an async iterator that follows cursors lazily, so a long history is not loaded into memory. Break out of the loop and no further page is fetched.
- **The filter follows the cursor.** The same `actorId` is sent on every page. Dropping it after page one would silently widen the scan to other users' events.
- **Only documented filters exist.** `auditFilters()` exposes the parameters `GET /v1/audit` documents and nothing else, so a typo is a compile error rather than an empty result.

To get an access token, log in as described in the [SDK quickstart](../sdk-quickstart.md) and the sessions tutorial (`build-your-own-auth/02-sessions-and-tokens.md`, in an open pull request when this was written). Access tokens last 15 minutes, which is fine for a script that runs and exits, and wrong for a daemon, which would need to refresh.

## Step 2: deliver through the plugin

The Slack example lives in `examples/plugins/slack-notification-channel/`. Its `send` function takes a message, posts it to a webhook, and returns a typed `Result` rather than throwing:

```ts
import { createSlackNotificationPlugin } from "./examples/plugins/slack-notification-channel/index.js";

const slack = createSlackNotificationPlugin({
  webhookUrl: process.env["SLACK_WEBHOOK_URL"],
});

const failures: string[] = [];
for await (const event of client.audit.queryEvents({ filter })) {
  if (event.action.endsWith("_failed")) {
    failures.push(`${event.occurredAt} ${event.action}`);
  }
}

const receipt = await slack.send({
  id: "digest-1",
  recipient: "",
  channel: "webhook",
  subject: "Failed actions for usr_1",
  body: failures.join("\n"),
});
```

An empty `recipient` falls back to the configured webhook URL. A webhook that is down comes back as `Result.err(SlackTransportError)`, and a slow one as `SlackTimeoutError` after five seconds. Your digest job decides what a failed delivery means (retry, alert, give up) instead of inheriting a thrown exception.

Why the plugin returns a `Result` and does not throw: an integration job often delivers to several places, and one broken destination should not abort the others. A typed error is something you can collect and report at the end.

## The tested version

The code above is not pseudocode. `tests/examples/building-on-verixa.spec.ts` runs it with the two HTTP boundaries replaced by fakes, and asserts that:

- both audit pages are fetched, the second with the cursor from the first, and both carry the `actorId` filter;
- only the failed action reaches Slack;
- a `503` from the webhook produces an error `Result` instead of a throw.

It uses fakes because a tutorial test that needs a running API, a database and a Slack workspace stops being run. The seam it fakes is `fetch`, which both the SDK client and the plugin accept by design, so nothing in the real code was altered to make it testable.

Related code and tests this builds on:

| Piece                         | Code                                                       | Tests                                                |
| ----------------------------- | ---------------------------------------------------------- | ---------------------------------------------------- |
| Audit resource and pagination | `packages/sdk/src/resources/audit.ts`, `src/pagination.ts` | `audit.spec.ts`, `pagination.spec.ts` (same folders) |
| Filter builder                | `packages/sdk/src/filters.ts`                              | `packages/sdk/src/filters.spec.ts`                   |
| Typed errors                  | `packages/sdk/src/errors.ts`                               | `packages/sdk/src/errors.spec.ts`                    |
| Slack channel plugin          | `examples/plugins/slack-notification-channel/index.ts`     | `tests/examples/slack-notification-channel.spec.ts`  |
| The whole integration         | this tutorial                                              | `tests/examples/building-on-verixa.spec.ts`          |

## What is missing today

Being straight about this saves you an afternoon.

- **There is no CLI.** The roadmap includes an admin and local-dev CLI, and this tutorial would use it to seed data and fetch a token. There is no `apps/cli` in the repository yet. Use `curl` and the SDK, as the quickstarts do.
- **`VerixaPlugin` is not wired into the running API.** [Plugin development](../plugin-development.md) describes the `VerixaPlugin` contract and `createPluginSystem` in `apps/api/src/composition/plugins.ts`. At the time of writing nothing calls `createPluginSystem` from the composition root, so registering a plugin through it does not yet take effect in a running API. The Slack example avoids this by subscribing to the `DomainEventPublisher` directly, which is wired. If you build a plugin today, follow the example's approach and check the composition root before relying on the registry.
- **The SDK has few typed resources.** Typed clients exist for audit queries and a user listing whose route is not yet served. For anything else use `client.get` and `client.request`, which work for every route.
- **The deep-import rule for the SDK is a separate change.** Importing `@verixa/sdk/src/...` works in a checkout and you should not do it: only what the package root exports is public.

## Judgement calls

- **Why not put the digest logic in a plugin?** A plugin runs inside the Verixa process, so a bug or a slow Slack call is your problem and Verixa's at once. Reading audit data does not need to be in-process, so it is not.
- **Why not poll the audit log to simulate events?** It works, and it is wrong for anything time-sensitive: you trade latency for load, and you must track a cursor between runs. Use a domain-event subscriber when you need "as it happens".
- **Why fake `fetch` rather than a mock server?** A fake at the boundary tests your logic and the real client code. A mock server also tests that HTTP works, which is not what is at risk here and which makes the test slower and flakier.

## Where to go next

- [SDK quickstart](../sdk-quickstart.md) for pagination, filters, retries and generated types.
- [Plugin development](../plugin-development.md) for the plugin contract and fault isolation.
