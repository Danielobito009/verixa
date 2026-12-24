import { randomUUID } from "node:crypto";
import { STATUS_CODES } from "node:http";

import {
  CORRELATION_ID_HEADER,
  getActiveTraceId,
  isValidCorrelationId,
  runWithRequestContext,
} from "@verixa/observability";
import {
  LogController,
  type FastifyBaseLogger,
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyTypeProvider,
  type FastifyTypeProviderDefault,
  type RawReplyDefaultExpression,
  type RawRequestDefaultExpression,
  type RawServerBase,
  type RawServerDefault,
} from "fastify";

import { resolveRouteTemplate } from "./http-metrics.js";

export const REQUEST_ID_HEADER = CORRELATION_ID_HEADER;
export const TRACE_ID_HEADER = "x-trace-id";

declare module "fastify" {
  interface FastifyRequest {
    requestId: string;
    traceId?: string;
  }
}

export interface RequestContextOptions {
  headerName?: string;
  generateId?: () => string;
}

/**
 * Extracts the trace ID from a W3C traceparent header:
 * Format: {version}-{trace_id}-{parent_id}-{trace_flags}
 * Example: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
 */
function parseTraceParent(header: unknown): string | undefined {
  if (typeof header !== "string") return undefined;
  const parts = header.trim().split("-");
  if (parts.length >= 4 && parts[1]?.length === 32) {
    return parts[1];
  }
  return undefined;
}

/**
 * Request context, correlation ID, and distributed OpenTelemetry trace ID linkage plugin.
 *
 * 1. Checks for an inbound `X-Request-Id` (or configured header). Reuses it if it is a UUID; otherwise generates a UUID v4.
 * 2. Extracts or detects the OpenTelemetry trace ID (from active span, traceparent header, or x-trace-id header).
 * 3. Binds correlation ID and trace ID into the AsyncLocalStorage RequestContext foundation.
 * 4. Echoes `X-Request-Id` and `X-Trace-Id` on outgoing response headers.
 * 5. Binds `requestId` and `traceId` to the child logger context so every log line is navigable across pillars.
 *
 * Register it before any hook that can answer a request itself (CORS, rate limiting), or those
 * responses go out without an `X-Request-Id`.
 */
export function registerRequestContext<
  Server extends RawServerBase = RawServerDefault,
  Request extends RawRequestDefaultExpression<Server> = RawRequestDefaultExpression<Server>,
  Reply extends RawReplyDefaultExpression<Server> = RawReplyDefaultExpression<Server>,
  Logger extends FastifyBaseLogger = FastifyBaseLogger,
  TypeProvider extends FastifyTypeProvider = FastifyTypeProviderDefault,
>(
  app: FastifyInstance<Server, Request, Reply, Logger, TypeProvider>,
  options: RequestContextOptions = {},
): void {
  const headerName = (options.headerName ?? REQUEST_ID_HEADER).toLowerCase();
  const generateId = options.generateId ?? randomUUID;

  // Decided where Fastify assigns `request.id`, so its own log lines and the errors it answers
  // before any hook runs use the same ID.
  app.setGenReqId((request) => {
    const inboundId = request.headers[headerName];
    return isValidCorrelationId(inboundId) ? inboundId : generateId();
  });

  app.addHook("onRequest", (request: FastifyRequest, reply: FastifyReply, done: () => void) => {
    const requestId = request.id;

    // Extract traceId from inbound headers or active OpenTelemetry span
    const inboundTraceId =
      (typeof request.headers[TRACE_ID_HEADER] === "string" &&
        request.headers[TRACE_ID_HEADER].trim()) ||
      parseTraceParent(request.headers["traceparent"]) ||
      getActiveTraceId();

    const traceId = inboundTraceId || undefined;

    // Assign to Fastify request object
    request.requestId = requestId;
    if (traceId) {
      request.traceId = traceId;
    }

    // Echo correlation ID and trace ID in response headers
    reply.header(headerName, requestId);
    if (traceId) {
      reply.header(TRACE_ID_HEADER, traceId);
    }

    // Attach requestId and traceId to child logger context
    if (typeof request.log?.child === "function") {
      request.log = request.log.child({
        requestId,
        ...(traceId ? { traceId } : {}),
      });
    }

    // Run remaining request lifecycle within RequestContext AsyncLocalStorage
    runWithRequestContext(
      {
        correlationId: requestId,
        ...(traceId ? { traceId } : {}),
        route: resolveRouteTemplate(request),
      },
      () => {
        done();
      },
    );
  });
}

/**
 * Fastify logs "incoming request" before any hook runs, so before the request context exists. This
 * gives that one line the same correlation ID and route as the rest of the request.
 */
export class RequestContextLogController extends LogController {
  override incomingRequest(request: FastifyRequest, reply: FastifyReply): void {
    runWithRequestContext(
      { correlationId: request.id, route: resolveRouteTemplate(request) },
      () => {
        super.incomingRequest(request, reply);
      },
    );
  }
}

/**
 * Fastify's `frameworkErrors` handler, for requests refused while routing (an undecodable URL, an
 * over-long path parameter). No hook runs for those, so the correlation ID is added here; the
 * status and body are Fastify's own.
 */
export function replyToFrameworkError(
  error: FastifyError,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  const statusCode = error.statusCode ?? 500;
  void reply.status(statusCode).header(REQUEST_ID_HEADER, request.id).send({
    error: STATUS_CODES[statusCode],
    code: error.code,
    message: error.message,
    statusCode,
  });
}

/**
 * Helper to build outbound request headers containing correlation and distributed trace tracking.
 */
export function propagateRequestContext(
  request: FastifyRequest,
  headers: Record<string, string> = {},
): Record<string, string> {
  const id = request.requestId || request.id;
  const traceId = request.traceId;
  const result: Record<string, string> = { ...headers };

  if (id) {
    result[REQUEST_ID_HEADER] = id;
  }
  if (traceId) {
    result[TRACE_ID_HEADER] = traceId;
  }

  return result;
}

export default registerRequestContext;
