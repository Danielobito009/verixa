import { randomUUID } from "node:crypto";

import { currentOrNewCorrelationId, runWithRequestContext } from "@verixa/observability";

import type { NotificationDeliveryQueue } from "../application/ports/delivery-queue.js";
import type { NotificationMessage } from "../application/ports/notification-sender.js";

/** A notification that has been given the correlation ID of whatever caused it. */
export type CorrelatedNotification = NotificationMessage & { readonly correlationId: string };

/**
 * Stamps a notification with the current correlation ID, or a new one if no request caused it. An
 * ID already on it is kept: a replayed dead letter belongs to the request that first sent it, not
 * to the operator replaying it.
 */
export function correlateNotification(message: NotificationMessage): CorrelatedNotification {
  return { ...message, correlationId: message.correlationId ?? currentOrNewCorrelationId() };
}

/**
 * Runs a job under the correlation ID in its payload, so the worker's logs and outbound calls
 * carry the ID of the request that enqueued it. A payload without one gets a new ID rather than
 * the worker's own context, which did not cause the job.
 */
export function runCorrelatedJob<T>(message: NotificationMessage, job: () => T): T {
  return runWithRequestContext({ correlationId: message.correlationId ?? randomUUID() }, job);
}

/** Delivery queue decorator that stamps every payload before it reaches the underlying queue. */
export class CorrelatedDeliveryQueue implements NotificationDeliveryQueue {
  constructor(private readonly queue: NotificationDeliveryQueue) {}

  enqueue(message: NotificationMessage): Promise<void> {
    return this.queue.enqueue(correlateNotification(message));
  }
}
