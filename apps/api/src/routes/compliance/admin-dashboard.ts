import {
  COMPLIANCE_DASHBOARD_PANELS,
  MAX_CONSENT_TREND_DAYS,
  MAX_DASHBOARD_LIST_LIMIT,
  type ComplianceDashboardPanelName,
} from "@verixa/compliance";
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  RawReplyDefaultExpression,
  RawRequestDefaultExpression,
  RawServerDefault,
} from "fastify";
import { z } from "zod";

import type { Container } from "../../composition-root.js";
import { sendApiError, sendError } from "../../http/error-response.js";
import { registerZodSchema } from "../../openapi/zod-registry.js";

/**
 * One permission gates the whole dashboard. Per-panel permissions would let a
 * deployment grant "see legal holds" without "see erasure requests", but every
 * panel here is already reduced to triage fields, so there is no panel whose
 * exposure is meaningfully worse than another's. Splitting would add four
 * permissions to administer for no reduction in what a holder can learn.
 */
export const COMPLIANCE_DASHBOARD_PERMISSION = "compliance:dashboard:read";

/**
 * Tighter than the global default. Each request fans out to up to five
 * subsystem reads, and only a handful of governance staff use this view, so a
 * low ceiling costs them nothing and bounds the load a stolen or misbehaving
 * credential can place on the stores behind it.
 */
const rateLimit = { max: 30, timeWindowMs: 60_000 };

const dashboardQueryZod = z
  .object({
    limit: z.coerce.number().int().min(1).max(MAX_DASHBOARD_LIST_LIMIT).optional(),
    trendDays: z.coerce.number().int().min(1).max(MAX_CONSENT_TREND_DAYS).optional(),
  })
  .strict();

type DashboardQuery = z.infer<typeof dashboardQueryZod>;

const PANEL_ROUTES: readonly {
  readonly path: string;
  readonly panel: ComplianceDashboardPanelName;
}[] = [
  { path: "/export-requests", panel: "exportRequests" },
  { path: "/erasure-requests", panel: "erasureRequests" },
  { path: "/legal-holds", panel: "legalHolds" },
  { path: "/retention-runs", panel: "retentionRuns" },
  { path: "/consent-withdrawals", panel: "consentWithdrawals" },
];

function userIdFrom(request: FastifyRequest): string | undefined {
  const value = request.headers["x-user-id"];
  const userId = Array.isArray(value) ? value[0] : value;
  return userId === undefined || userId.length === 0 ? undefined : userId;
}

/**
 * Read-only compliance dashboard for governance admins.
 *
 * The handlers only authenticate, authorize and translate; every panel is
 * built, capped and field-filtered by `GetComplianceDashboard`.
 */
export function registerComplianceAdminDashboardRoutes<TLogger extends FastifyBaseLogger>(
  app: FastifyInstance<
    RawServerDefault,
    RawRequestDefaultExpression,
    RawReplyDefaultExpression,
    TLogger
  >,
  container: Container,
): void {
  if (container.complianceDashboard === undefined) {
    throw new Error("Compliance dashboard routes require the GetComplianceDashboard use case.");
  }
  const dashboard = container.complianceDashboard;
  const query = registerZodSchema(app, "ComplianceDashboardQuery", dashboardQueryZod);

  // Authorization runs before the use case so an unauthorized caller cannot
  // cause any source to be queried, not merely be denied its result.
  async function authorize(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
    const userId = userIdFrom(request);
    if (userId === undefined) {
      sendApiError(reply, "AUTHENTICATION_FAILED", "Authentication is required.");
      return false;
    }
    if (
      !(await container.authorization.hasPermission(userId, null, COMPLIANCE_DASHBOARD_PERMISSION))
    ) {
      sendApiError(reply, "FORBIDDEN", "Permission denied.");
      return false;
    }
    return true;
  }

  const handler =
    (panels: readonly ComplianceDashboardPanelName[]) =>
    async (request: FastifyRequest<{ Querystring: DashboardQuery }>, reply: FastifyReply) => {
      try {
        if (!(await authorize(request, reply))) return;
        return reply.send(
          await dashboard.execute({
            panels,
            ...(request.query.limit === undefined ? {} : { limit: request.query.limit }),
            ...(request.query.trendDays === undefined
              ? {}
              : { trendDays: request.query.trendDays }),
          }),
        );
      } catch (error) {
        sendError(reply, error);
      }
    };

  const options = { schema: { querystring: query, tags: ["Compliance"] }, config: { rateLimit } };

  app.get<{ Querystring: DashboardQuery }>("/", options, handler(COMPLIANCE_DASHBOARD_PANELS));
  for (const { path, panel } of PANEL_ROUTES) {
    app.get<{ Querystring: DashboardQuery }>(path, options, handler([panel]));
  }
}
