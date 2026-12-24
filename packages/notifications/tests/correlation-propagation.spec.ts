import {
  CORRELATION_ID_HEADER,
  getCorrelationId,
  isValidCorrelationId,
  runWithRequestContext,
} from "@verixa/observability";
import { Result } from "@verixa/shared-kernel";
import { describe, expect, it } from "vitest";

import {
  CorrelatedDeliveryQueue,
  HttpNotificationSender,
  InMemoryDeadLetterStore,
  NotificationCredentialNotifier,
  ReplayDeadLetterNotification,
  runCorrelatedJob,
  type NotificationDeliveryQueue,
  type NotificationMessage,
} from "../index.js";

const ORIGIN = "7fa98b5a-1b4d-44a3-83f1-4db52a829e1f";
const OPERATOR = "7fa98b5a-1b4d-44a3-83f1-4db52a829e20";

const message: NotificationMessage = {
  id: "n-1",
  channel: "email",
  recipient: "user@example.com",
  subject: "Hello",
  body: "Hi",
};

/** Holds payloads as JSON, as a real broker would, so nothing survives except what was written. */
class SerializingQueue implements NotificationDeliveryQueue {
  private readonly payloads: string[] = [];

  enqueue(queued: NotificationMessage): Promise<void> {
    this.payloads.push(JSON.stringify(queued));
    return Promise.resolve();
  }

  take(): NotificationMessage {
    return JSON.parse(this.payloads.shift() ?? "null") as NotificationMessage;
  }
}

function recordingSender() {
  const sentIds: (string | null)[] = [];
  const sender = new HttpNotificationSender({
    fetchFn: (_url, init) => {
      sentIds.push(new Headers(init?.headers).get(CORRELATION_ID_HEADER));
      return Promise.resolve(new Response(null, { status: 202 }));
    },
  });
  return { sender, sentIds };
}

describe("correlation ID propagation", () => {
  it("goes out with a notification sent during the request", async () => {
    const { sender, sentIds } = recordingSender();
    const notifier = new NotificationCredentialNotifier(sender);

    await runWithRequestContext({ correlationId: ORIGIN }, () =>
      notifier.sendPasswordReset({
        email: "user@example.com",
        rawToken: "raw",
        expiresAt: new Date("2026-01-01T00:00:00.000Z"),
      }),
    );

    expect(sentIds).toEqual([ORIGIN]);
  });

  it("survives the queue and is restored while the job runs", async () => {
    const queue = new SerializingQueue();
    const { sender, sentIds } = recordingSender();

    await runWithRequestContext({ correlationId: ORIGIN }, () =>
      new CorrelatedDeliveryQueue(queue).enqueue(message),
    );
    // The request is over: the worker only has the payload.
    const job = queue.take();
    expect(getCorrelationId()).toBeUndefined();

    const seenByJob = await runCorrelatedJob(job, async () => {
      expect(Result.isOk(await sender.send(job))).toBe(true);
      return getCorrelationId();
    });

    expect(job.correlationId).toBe(ORIGIN);
    expect(seenByJob).toBe(ORIGIN);
    expect(sentIds).toEqual([ORIGIN]);
  });

  it("is sent from the payload even if the worker does not restore the context", async () => {
    const { sender, sentIds } = recordingSender();

    await sender.send({ ...message, correlationId: ORIGIN });

    expect(sentIds).toEqual([ORIGIN]);
  });

  it("gives a job no request started a new ID, never undefined", async () => {
    const queue = new SerializingQueue();
    const correlated = new CorrelatedDeliveryQueue(queue);
    await correlated.enqueue(message);
    await correlated.enqueue(message);
    const [first, second] = [queue.take(), queue.take()];

    expect(isValidCorrelationId(first.correlationId)).toBe(true);
    expect(isValidCorrelationId(second.correlationId)).toBe(true);
    expect(second.correlationId).not.toBe(first.correlationId);

    // A payload queued before correlation IDs existed, picked up inside an unrelated context.
    const legacy = runWithRequestContext({ correlationId: OPERATOR }, () =>
      runCorrelatedJob(message, getCorrelationId),
    );
    expect(isValidCorrelationId(legacy)).toBe(true);
    expect(legacy).not.toBe(OPERATOR);
  });

  it("keeps the original ID when a dead letter is replayed by someone else", async () => {
    const queue = new SerializingQueue();
    const deadLetters = new InMemoryDeadLetterStore();
    await deadLetters.save({
      notification: { ...message, correlationId: ORIGIN },
      failures: [],
      exhaustedAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    await runWithRequestContext({ correlationId: OPERATOR }, () =>
      new ReplayDeadLetterNotification(deadLetters, new CorrelatedDeliveryQueue(queue)).execute(
        message.id,
      ),
    );

    expect(queue.take().correlationId).toBe(ORIGIN);
  });
});
