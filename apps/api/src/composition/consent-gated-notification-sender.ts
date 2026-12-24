import type { ConsentGuard } from "@verixa/compliance";
import {
  NotificationError,
  type DeliveryReceipt,
  type NotificationMessage,
  type NotificationSender,
} from "@verixa/notifications";
import { Result } from "@verixa/shared-kernel";

/** Purpose consent is recorded under for marketing messages. */
export const MARKETING_CONSENT_PURPOSE = "marketing_notifications";

/** A marketing message was not sent because the recipient has not consented. */
export class NotificationConsentRequiredError extends NotificationError {
  readonly code = "NOTIFICATION_CONSENT_REQUIRED";
  readonly httpStatusHint = 403;

  constructor(message = "Recipient has not consented to marketing notifications") {
    super(message);
  }
}

/**
 * Decorates a `NotificationSender` so marketing messages are delivered only to subjects whose
 * current consent state allows it.
 *
 * Only the `marketing` category is gated. Security, account, billing and product messages pass
 * through untouched: they are needed to operate the account, and gating them would let a consent
 * withdrawal silence a password-reset email. A marketing message with no `subjectId` is refused
 * rather than sent, because an unattributed marketing message cannot be shown to have consent.
 */
export class ConsentGatedNotificationSender implements NotificationSender {
  constructor(
    private readonly inner: NotificationSender,
    private readonly guard: ConsentGuard,
  ) {}

  async send(message: NotificationMessage): Promise<Result<DeliveryReceipt, NotificationError>> {
    if (message.category !== "marketing") {
      return this.inner.send(message);
    }

    if (message.subjectId === undefined) {
      return Result.err(
        new NotificationConsentRequiredError(
          "Marketing notifications must identify the subject whose consent applies",
        ),
      );
    }

    const decision = await this.guard.check({
      subjectId: message.subjectId,
      purpose: MARKETING_CONSENT_PURPOSE,
    });
    if (Result.isErr(decision)) {
      return Result.err(new NotificationConsentRequiredError(decision.error.message));
    }

    return this.inner.send(message);
  }
}
