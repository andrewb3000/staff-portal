import { loadOrgUsageSummary } from '@/modules/billing/org-usage.server';
import { loadOrgUsageDashboard } from '@/modules/billing/usage.server';
import { respondWithApiError } from '@/server/error-response';
import { EnvVariables } from '@/server/iface';
import { logApiSuccess } from '@/server/logger';
import { authMiddleware, getToken } from '@/server/middleware';
import { createSuccessResponse } from '@/server/response';
import { createRequestLogger } from '@/utils/logger';
import { Hono } from 'hono';

const usage = new Hono<{ Variables: EnvVariables }>();

/**
 * Organization and project names are DNS-1123 labels. `orgName` ends up in
 * the control-plane URL path, so anything else (e.g. `x/../..`) is rejected.
 */
const RESOURCE_NAME = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;

/**
 * GET /api/usage?orgName=&cycle=current
 *
 * Compact org usage summary for the overview card, read from Milo's
 * UsageQuery with the staff member's token.
 */
usage.get('/', authMiddleware(), async (c) => {
  const startTime = performance.now();
  const reqLogger = createRequestLogger(c);
  const reqId = c.get('requestId');
  const path = c.req.path;

  const orgName = c.req.query('orgName');
  if (!orgName || !RESOURCE_NAME.test(orgName)) {
    return c.json(
      {
        requestId: reqId,
        code: 'BAD_REQUEST',
        error: 'orgName must be an organization name',
        path,
      },
      400
    );
  }

  try {
    const token = getToken(c);
    const summary = await loadOrgUsageSummary(orgName, token, c.req.query('cycle') ?? 'current');

    const duration = Math.round(performance.now() - startTime);
    logApiSuccess(reqLogger, {
      path,
      method: c.req.method,
      duration,
      userAgent: c.req.header('User-Agent'),
      ip: c.req.header('x-forwarded-for') || 'unknown',
    });

    return c.json(createSuccessResponse(reqId, summary, path), 200, {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
  } catch (error) {
    return respondWithApiError(c, error, { startTime, path, logPath: path });
  }
});

/**
 * GET /api/usage/dashboard?orgName=&project=&cycle=&billingAccount=&samePoint=
 *
 * Full usage dashboard: billing-cycle windows, grouped meters, and
 * per-dimension series for the org usage page.
 */
usage.get('/dashboard', authMiddleware(), async (c) => {
  const startTime = performance.now();
  const reqLogger = createRequestLogger(c);
  const reqId = c.get('requestId');
  const path = c.req.path;

  const orgName = c.req.query('orgName');
  if (!orgName || !RESOURCE_NAME.test(orgName)) {
    return c.json(
      {
        requestId: reqId,
        code: 'BAD_REQUEST',
        error: 'orgName must be an organization name',
        path,
      },
      400
    );
  }

  const project = c.req.query('project');
  if (project && project !== 'all' && !RESOURCE_NAME.test(project)) {
    return c.json(
      {
        requestId: reqId,
        code: 'BAD_REQUEST',
        error: 'project must be a project name',
        path,
      },
      400
    );
  }

  const billingAccount = c.req.query('billingAccount');
  if (billingAccount && !RESOURCE_NAME.test(billingAccount)) {
    return c.json(
      {
        requestId: reqId,
        code: 'BAD_REQUEST',
        error: 'billingAccount must be a billing account name',
        path,
      },
      400
    );
  }

  const samePoint = c.req.query('samePoint') === 'true';

  try {
    const token = getToken(c);
    const dashboard = await loadOrgUsageDashboard(orgName, token, {
      projectParam: project,
      cycleParam: c.req.query('cycle'),
      billingAccountParam: billingAccount,
      samePoint,
    });

    const duration = Math.round(performance.now() - startTime);
    logApiSuccess(reqLogger, {
      path,
      method: c.req.method,
      duration,
      userAgent: c.req.header('User-Agent'),
      ip: c.req.header('x-forwarded-for') || 'unknown',
    });

    return c.json(createSuccessResponse(reqId, dashboard, path), 200, {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
  } catch (error) {
    return respondWithApiError(c, error, { startTime, path, logPath: path });
  }
});

export { usage as usageRoutes };
