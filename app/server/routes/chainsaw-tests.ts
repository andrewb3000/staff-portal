import { respondWithApiError } from '@/server/error-response';
import { EnvVariables } from '@/server/iface';
import { computeStepHistory } from '@/server/lib/chainsaw-step-history';
import { computeStepTiming } from '@/server/lib/chainsaw-step-timing';
import {
  runVmInstantQuery,
  runVmRangeQuery,
  runVmRawSamplesQuery,
  seriesKey,
} from '@/server/lib/vm-query';
import type { PromMatrixSeries, PromVectorSample } from '@/server/lib/vm-query';
import { logApiSuccess } from '@/server/logger';
import { authMiddleware } from '@/server/middleware';
import { createSuccessResponse } from '@/server/response';
import { BadRequestError } from '@/utils/errors';
import { createRequestLogger } from '@/utils/logger';
import { Hono } from 'hono';
import { z } from 'zod';

export const chainsawTestsRoutes = new Hono<{ Variables: EnvVariables }>();

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
// Tightened from 1h: a coarser grid collapses more same-hour runs onto one
// tick. Now that history[].timestamp comes from timestamp_with_name (see
// pairRangeSeries below) rather than the grid point, whichever tick survives
// still carries its own real $ts — a coarse step only risks a missing tick,
// never a wrong one.
const LIST_STEP = '30m';
const DETAIL_LOOKBACK = '30m';
const DETAIL_WINDOW_PATTERN = /^\d+[hd]$/;
const DEFAULT_DETAIL_WINDOW = '7d';
// The trend page's 7d/14d/30d picker — the only windows the history
// endpoint serves. Well inside prod VMCluster retention (180d).
const HISTORY_DAYS = [7, 14, 30] as const;
const DEFAULT_HISTORY_DAYS = 30;
const SAFE_LABEL = /^[A-Za-z0-9_.:-]{1,128}$/;
const GITHUB_ACTIONS_URL =
  'https://github.com/datum-cloud/infra/actions/workflows/run-e2e-tests.yaml';

interface ChainsawTestRun {
  timestamp: number;
  passed: boolean;
}

interface ChainsawTestRow {
  key: string;
  test: string;
  suite: string;
  environment: string;
  history: ChainsawTestRun[];
  latest: ChainsawTestRun | null;
  grafanaUrl: string;
  docsUrl: string;
}

// The Chainsaw E2E dashboard is split per environment (datum-cloud/infra#5942):
// uid chainsaw-e2e-<env>, slug chainsaw-e2e-tests-<env>. Anything that isn't
// staging (including "unknown") falls back to prod.
function grafanaEnv(environment: string): 'staging' | 'prod' {
  return environment === 'staging' ? 'staging' : 'prod';
}

function grafanaHost(environment: string): string {
  return `grafana.${grafanaEnv(environment)}.env.datum.net`;
}

// stability=stable matches the chainsaw_test_result{stability="stable"} filter
// this route queries, so the dashboard shows the same runs as the row.
// var-datasource is left unset so each Grafana uses its own default.
function grafanaUrlFor(suite: string, test: string, environment: string): string {
  const env = grafanaEnv(environment);
  return `https://${grafanaHost(environment)}/d/chainsaw-e2e-${env}/chainsaw-e2e-tests-${env}?orgId=1&from=now-7d&to=now&timezone=utc&var-suite=${encodeURIComponent(suite)}&var-stability=stable&var-test=${encodeURIComponent(test)}`;
}

// Every construct test's README.md lives at this path by convention
// (see datum-cloud/infra's tests/README.md anatomy section) — the
// "Validates" / "Stability" / "Skips" writeup for that specific test.
function docsUrlFor(suite: string, test: string): string {
  return `https://github.com/datum-cloud/infra/blob/main/tests/construct/${encodeURIComponent(suite)}/${encodeURIComponent(test)}/README.md`;
}

// Joins a value range-query's series to the matching timestamp_with_name
// series (same label set, same grid) so each point can carry the real CI
// push time instead of the query_range grid point. Also dedupes consecutive
// grid points that resolve to the same underlying sample — the grid can
// repeat a run several times over its width.
function pairRangeSeries(
  values: PromMatrixSeries[],
  timestamps: PromMatrixSeries[]
): { metric: Record<string, string>; points: { timestamp: number; value: string }[] }[] {
  const timestampsByKey = new Map<string, PromMatrixSeries>();
  for (const s of timestamps) timestampsByKey.set(seriesKey(s.metric), s);

  return values.map((series) => {
    const tsSeries = timestampsByKey.get(seriesKey(series.metric));
    const points: { timestamp: number; value: string }[] = [];
    let lastTimestamp: number | null = null;

    series.values.forEach(([gridTs, value], i) => {
      const realSeconds = tsSeries ? parseFloat(tsSeries.values[i]?.[1] ?? '') : NaN;
      const timestamp = Number.isFinite(realSeconds)
        ? Math.round(realSeconds * 1000)
        : gridTs * 1000;
      if (timestamp === lastTimestamp) return;
      lastTimestamp = timestamp;
      points.push({ timestamp, value });
    });

    return { metric: series.metric, points };
  });
}

chainsawTestsRoutes.post('/', authMiddleware(), async (c) => {
  const startTime = performance.now();
  const reqLogger = createRequestLogger(c);
  const reqId = c.get('requestId');

  reqLogger.info('Chainsaw Tests API Request Started', {
    path: c.req.path,
    method: c.req.method,
  });

  try {
    const { getMcpClient } = await import('@/modules/assistant/tools/mcp-client');

    const client = await getMcpClient();
    if (!client) {
      throw new Error('MCP is not configured or unreachable');
    }

    const rangeOpts = {
      start: new Date(Date.now() - THREE_DAYS_MS).toISOString(),
      end: new Date().toISOString(),
      step: LIST_STEP,
    };

    // Only tests someone has explicitly vouched for as "expected to pass
    // every run" — an unlabeled test is excluded, not defaulted in. See
    // metadata.labels.stability on each tests/construct/**/chainsaw-test.yaml.
    const [values, timestamps] = await Promise.all([
      runVmRangeQuery(
        client,
        'last_over_time(chainsaw_test_result{stability="stable"}[30m])',
        rangeOpts
      ),
      runVmRangeQuery(
        client,
        'timestamp_with_name(chainsaw_test_result{stability="stable"}[30m])',
        rangeOpts
      ),
    ]);

    const tests: ChainsawTestRow[] = pairRangeSeries(values, timestamps)
      .map(({ metric, points }) => {
        const test = metric.test ?? 'unknown';
        const suite = metric.suite ?? 'unknown';
        const environment = metric.environment ?? 'unknown';
        const history: ChainsawTestRun[] = points
          .map(({ timestamp, value }) => ({ timestamp, passed: parseFloat(value) === 1 }))
          .sort((a, b) => a.timestamp - b.timestamp);

        return {
          key: `${suite}/${test}/${environment}`,
          test,
          suite,
          environment,
          history,
          latest: history.length > 0 ? history[history.length - 1] : null,
          grafanaUrl: grafanaUrlFor(suite, test, environment),
          docsUrl: docsUrlFor(suite, test),
        };
      })
      .sort((a, b) => a.test.localeCompare(b.test));

    const data = { tests, githubActionsUrl: GITHUB_ACTIONS_URL };

    const duration = Math.round(performance.now() - startTime);

    logApiSuccess(reqLogger, {
      path: c.req.path,
      method: c.req.method,
      duration,
    });

    return c.json(createSuccessResponse(reqId, data, c.req.path), 200, {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
  } catch (error) {
    return respondWithApiError(c, error, { startTime, path: '/chainsaw-tests' });
  }
});

const stepTimingRequestSchema = z.object({
  test: z.string().regex(SAFE_LABEL),
  suite: z.string().regex(SAFE_LABEL),
  environment: z.string().regex(SAFE_LABEL),
  timestamp: z
    .number()
    .int()
    .min(0)
    // Checked against Date.now() here, at parse time, rather than via
    // .max() on this module-level schema — a .max() bound would capture
    // Date.now() once, when the module loads, and only ever grow staler
    // as the server process stays up.
    .refine((value) => value <= Date.now() + ONE_DAY_MS, {
      message: 'timestamp must not be more than 24h in the future',
    }),
  window: z.string().regex(DETAIL_WINDOW_PATTERN).optional(),
});

chainsawTestsRoutes.post('/step-timing', authMiddleware(), async (c) => {
  const startTime = performance.now();
  const reqLogger = createRequestLogger(c);
  const reqId = c.get('requestId');

  reqLogger.info('Chainsaw Step Timing API Request Started', {
    path: c.req.path,
    method: c.req.method,
  });

  try {
    const parsed = stepTimingRequestSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.message, reqId);
    }
    const { test, suite, environment, timestamp } = parsed.data;
    const window = parsed.data.window ?? DEFAULT_DETAIL_WINDOW;

    const { getMcpClient } = await import('@/modules/assistant/tools/mcp-client');
    const client = await getMcpClient();
    if (!client) {
      throw new Error('MCP is not configured or unreachable');
    }

    const selector = `test="${test}",suite="${suite}",environment="${environment}"`;
    const allStepMetrics = `{__name__=~"chainsaw_test_step_(duration_seconds|result|start_offset_seconds)",${selector}}`;
    const durationSelector = `chainsaw_test_step_duration_seconds{${selector}}`;

    const [thisRunSamples, timestampSamples, averageSamples, countSamples] = await Promise.all([
      runVmInstantQuery(client, `last_over_time(${allStepMetrics}[${DETAIL_LOOKBACK}])`, {
        time: timestamp,
      }),
      runVmInstantQuery(client, `timestamp_with_name(${durationSelector}[${DETAIL_LOOKBACK}])`, {
        time: timestamp,
      }),
      runVmInstantQuery(client, `avg_over_time(${durationSelector}[${window}])`, {
        time: timestamp,
      }),
      runVmInstantQuery(client, `count_over_time(${durationSelector}[${window}])`, {
        time: timestamp,
      }),
    ]);

    const { runTimestamp, totalDurationSeconds, steps } = computeStepTiming(
      thisRunSamples as PromVectorSample[],
      timestampSamples as PromVectorSample[],
      averageSamples as PromVectorSample[],
      countSamples as PromVectorSample[]
    );

    const data = {
      key: `${suite}/${test}/${environment}`,
      test,
      suite,
      environment,
      requestedTimestamp: timestamp,
      runTimestamp,
      totalDurationSeconds,
      steps,
      grafanaUrl: grafanaUrlFor(suite, test, environment),
      docsUrl: docsUrlFor(suite, test),
    };

    const duration = Math.round(performance.now() - startTime);

    logApiSuccess(reqLogger, {
      path: c.req.path,
      method: c.req.method,
      duration,
    });

    return c.json(createSuccessResponse(reqId, data, c.req.path), 200, {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
  } catch (error) {
    return respondWithApiError(c, error, { startTime, path: '/chainsaw-tests/step-timing' });
  }
});

const stepHistoryRequestSchema = z.object({
  test: z.string().regex(SAFE_LABEL),
  suite: z.string().regex(SAFE_LABEL),
  environment: z.string().regex(SAFE_LABEL),
  days: z
    .number()
    .int()
    .refine((value) => (HISTORY_DAYS as readonly number[]).includes(value), {
      message: `days must be one of ${HISTORY_DAYS.join(', ')}`,
    })
    .optional(),
});

// Every run of one test over the window, with per-step duration/pass-fail —
// the data behind the plugin's step timing trend page. Averages and
// run-vs-average comparisons are computed in the plugin, not here. Unlike the
// list route, there's no stability filter: any test with named steps works.
chainsawTestsRoutes.post('/step-timing/history', authMiddleware(), async (c) => {
  const startTime = performance.now();
  const reqLogger = createRequestLogger(c);
  const reqId = c.get('requestId');

  reqLogger.info('Chainsaw Step History API Request Started', {
    path: c.req.path,
    method: c.req.method,
  });

  try {
    const parsed = stepHistoryRequestSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      throw new BadRequestError(parsed.error.message, reqId);
    }
    const { test, suite, environment } = parsed.data;
    const days = parsed.data.days ?? DEFAULT_HISTORY_DAYS;

    const { getMcpClient } = await import('@/modules/assistant/tools/mcp-client');
    const client = await getMcpClient();
    if (!client) {
      throw new Error('MCP is not configured or unreachable');
    }

    // Raw range selectors, evaluated at now: publish-test-metrics stamps every
    // series in a push with the report's endTime, so each run is exactly one
    // sample per series at its real CI push time — no query_range grid,
    // timestamp_with_name join or dedupe needed (see computeStepHistory).
    const selector = `test="${test}",suite="${suite}",environment="${environment}"`;
    const [stepSeries, resultSeries] = await Promise.all([
      runVmRawSamplesQuery(
        client,
        `{__name__=~"chainsaw_test_step_(duration_seconds|result|start_offset_seconds)",${selector}}[${days}d]`
      ),
      runVmRawSamplesQuery(client, `chainsaw_test_result{${selector}}[${days}d]`),
    ]);

    const { steps, runs } = computeStepHistory(stepSeries, resultSeries);

    const data = {
      key: `${suite}/${test}/${environment}`,
      test,
      suite,
      environment,
      days,
      steps,
      runs,
      grafanaUrl: grafanaUrlFor(suite, test, environment),
      docsUrl: docsUrlFor(suite, test),
    };

    const duration = Math.round(performance.now() - startTime);

    logApiSuccess(reqLogger, {
      path: c.req.path,
      method: c.req.method,
      duration,
    });

    return c.json(createSuccessResponse(reqId, data, c.req.path), 200, {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
  } catch (error) {
    return respondWithApiError(c, error, {
      startTime,
      path: '/chainsaw-tests/step-timing/history',
    });
  }
});
