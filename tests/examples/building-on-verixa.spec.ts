import { Result } from "@verixa/shared-kernel";
import { describe, expect, it, vi } from "vitest";

import {
  createSlackNotificationPlugin,
  type FetchLike,
} from "../../examples/plugins/slack-notification-channel/index.js";
// The SDK is imported from its curated root by path: `@verixa/sdk` is not a dependency of this
// package, and adding one would change the lockfile for a documentation example. The tutorial
// shows the real `@verixa/sdk` import.
import { VerixaClient, auditFilters } from "../../packages/sdk/index.js";

/**
 * The mini-integration from docs/guides/tutorials/building-on-verixa.md: an out-of-process script
 * reads a user's audit trail through the SDK and forwards a digest of failed actions through the
 * example Slack channel plugin. Both external HTTP boundaries are replaced with fakes so the test
 * is deterministic, but everything between them is the real code.
 */
const auditPages = [
  {
    items: [
      {
        id: "e1",
        sequence: 1,
        action: "user.login_succeeded",
        actorId: "usr_1",
        subjectId: "usr_1",
        occurredAt: "2026-01-01T00:00:00Z",
        metadata: {},
      },
    ],
    nextCursor: "c2",
    hasMore: true,
  },
  {
    items: [
      {
        id: "e2",
        sequence: 2,
        action: "user.login_failed",
        actorId: "usr_1",
        subjectId: "usr_1",
        occurredAt: "2026-01-01T00:01:00Z",
        metadata: {},
      },
    ],
    nextCursor: null,
    hasMore: false,
  },
];

function auditClient(requested: string[]): VerixaClient {
  let page = 0;
  return new VerixaClient({
    baseUrl: "http://localhost:3000",
    headers: { Authorization: "Bearer test-token" },
    fetch: (input) => {
      requested.push(input instanceof Request ? input.url : input.toString());
      const body = auditPages[page++] ?? auditPages[auditPages.length - 1];
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    },
  });
}

describe("building on Verixa: SDK plus the Slack example plugin", () => {
  it("forwards a digest of failed actions found by walking the audit log", async () => {
    const requested: string[] = [];
    const client = auditClient(requested);
    const posted: string[] = [];
    const fetchFn = vi.fn<FetchLike>((_url, init) => {
      posted.push(init?.body ?? "");
      return Promise.resolve({ ok: true, status: 200, statusText: "OK" });
    });
    const slack = createSlackNotificationPlugin({
      webhookUrl: "https://hooks.slack.com/services/T000/B000/TEST",
      fetchFn,
    });

    const failures: string[] = [];
    const filter = auditFilters().actorId("usr_1").build();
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

    expect(requested).toHaveLength(2);
    expect(requested[0]).toContain("actorId=usr_1");
    expect(requested[1]).toContain("cursor=c2");
    expect(requested[1]).toContain("actorId=usr_1");
    expect(Result.isOk(receipt)).toBe(true);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toContain("user.login_failed");
    expect(posted[0]).not.toContain("user.login_succeeded");
  });

  it("returns a typed error, not a throw, when the webhook is down", async () => {
    const slack = createSlackNotificationPlugin({
      webhookUrl: "https://hooks.slack.com/services/T000/B000/TEST",
      fetchFn: () => Promise.resolve({ ok: false, status: 503, statusText: "Service Unavailable" }),
    });

    const receipt = await slack.send({
      id: "digest-2",
      recipient: "",
      channel: "webhook",
      body: "x",
    });

    expect(Result.isErr(receipt)).toBe(true);
  });
});
