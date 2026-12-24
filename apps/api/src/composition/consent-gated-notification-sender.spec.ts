import {
  ConsentGuard,
  InMemoryConsentRecordRepository,
  RecordConsent,
  WithdrawConsent,
} from "@verixa/compliance";
import type { NotificationMessage, NotificationSender } from "@verixa/notifications";
import { InMemoryEventPublisher, Result } from "@verixa/shared-kernel";
import { describe, expect, it, vi } from "vitest";

import {
  ConsentGatedNotificationSender,
  MARKETING_CONSENT_PURPOSE,
  NotificationConsentRequiredError,
} from "./consent-gated-notification-sender.js";

function setup() {
  const repository = new InMemoryConsentRecordRepository();
  const publisher = new InMemoryEventPublisher();
  const innerSend = vi.fn((message: NotificationMessage) =>
    Promise.resolve(
      Result.ok({ messageId: message.id, channel: message.channel, deliveredAt: new Date() }),
    ),
  );
  const inner: NotificationSender = { send: innerSend };
  return {
    inner: { send: innerSend },
    sender: new ConsentGatedNotificationSender(inner, new ConsentGuard(repository)),
    record: new RecordConsent(repository, publisher),
    withdraw: new WithdrawConsent(repository, publisher),
  };
}

const message = (overrides: Partial<NotificationMessage> = {}): NotificationMessage => ({
  id: "m1",
  recipient: "u1@example.com",
  channel: "email",
  body: "hello",
  category: "marketing",
  subjectId: "u1",
  ...overrides,
});

describe("ConsentGatedNotificationSender", () => {
  it("refuses marketing without consent, sends after grant, refuses again after withdrawal", async () => {
    const { sender, inner, record, withdraw } = setup();

    const before = await sender.send(message());
    expect(Result.isErr(before) && before.error).toBeInstanceOf(NotificationConsentRequiredError);
    expect(inner.send).not.toHaveBeenCalled();

    await record.execute({
      policyVersion: "v1",
      subjectId: "u1",
      purpose: MARKETING_CONSENT_PURPOSE,
    });
    expect(Result.isOk(await sender.send(message()))).toBe(true);
    expect(inner.send).toHaveBeenCalledTimes(1);

    await withdraw.execute({ subjectId: "u1", purpose: MARKETING_CONSENT_PURPOSE });
    expect(Result.isErr(await sender.send(message()))).toBe(true);
    expect(inner.send).toHaveBeenCalledTimes(1);
  });

  it("refuses marketing that does not identify its subject", async () => {
    const { sender, inner } = setup();
    const result = await sender.send(message({ subjectId: undefined }));
    expect(Result.isErr(result)).toBe(true);
    expect(inner.send).not.toHaveBeenCalled();
  });

  it.each(["security", "account", "billing", "product", undefined] as const)(
    "does not gate %s messages",
    async (category) => {
      const { sender, inner } = setup();
      const result = await sender.send(message({ category, subjectId: undefined }));
      expect(Result.isOk(result)).toBe(true);
      expect(inner.send).toHaveBeenCalledTimes(1);
    },
  );
});
