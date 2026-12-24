import type { ConsentGuard } from "@verixa/compliance";
import { Result } from "@verixa/shared-kernel";
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyRequest,
  RawReplyDefaultExpression,
  RawRequestDefaultExpression,
  RawServerDefault,
  preHandlerAsyncHookHandler,
} from "fastify";

import { sendApiError } from "../http/error-response.js";

/** Picks the data subject a request acts on. Defaults to the authenticated user. */
export type ConsentSubjectResolver = (request: FastifyRequest) => string | undefined;

declare module "fastify" {
  interface FastifyInstance {
    /**
     * Returns a `preHandler` that lets the request through only while the subject's consent for
     * `purpose` is in force. Attach it per route: routes without it are not affected.
     */
    requireConsent(
      purpose: string,
      resolveSubject?: ConsentSubjectResolver,
    ): preHandlerAsyncHookHandler;
  }
}

const defaultSubject: ConsentSubjectResolver = (request) => request.principal?.userId;

/**
 * Builds the guard hook. It translates between HTTP and the guard and holds no consent logic: the
 * decision, including the fail-closed handling, belongs to `ConsentGuard`.
 */
export function createConsentGuardHook(
  guard: ConsentGuard,
  purpose: string,
  resolveSubject: ConsentSubjectResolver = defaultSubject,
): preHandlerAsyncHookHandler {
  return async (request, reply) => {
    const subjectId = resolveSubject(request);
    if (subjectId === undefined) {
      return sendApiError(reply, "AUTHENTICATION_FAILED", "Authentication is required.");
    }

    const decision = await guard.check({ subjectId, purpose });
    if (Result.isOk(decision)) {
      return;
    }

    if (decision.error.code === "CONSENT_REQUIRED") {
      return sendApiError(reply, "CONSENT_REQUIRED", decision.error.message, { purpose });
    }
    return sendApiError(reply, "VALIDATION_ERROR", decision.error.message);
  };
}

/** Decorates the app with `requireConsent`. Call it on the root instance, before routes register. */
export function registerConsentGuard<TLogger extends FastifyBaseLogger>(
  app: FastifyInstance<
    RawServerDefault,
    RawRequestDefaultExpression,
    RawReplyDefaultExpression,
    TLogger
  >,
  guard: ConsentGuard,
): void {
  app.decorate(
    "requireConsent",
    (purpose: string, resolveSubject?: ConsentSubjectResolver): preHandlerAsyncHookHandler =>
      createConsentGuardHook(guard, purpose, resolveSubject),
  );
}
