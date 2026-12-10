import { callGrafanaMcpTool, callMcpTool } from './mcp-client';
import { env } from '@/utils/config/env.server';
import { logger } from '@/utils/logger';
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';

const PACIFIC_TIME_ZONE = 'America/Los_Angeles';
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const BIGQUERY_TABLE_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_]+\.[A-Za-z0-9_]+$/;
const ACCESS_ERROR_PATTERN = /Access Denied|Not found: (Dataset|Table)/i;
const MAX_MONTHS_BACK = 18;
const FINAL_AFTER_DAY = 5;
const MAX_ERROR_CHARS = 300;
const HOSTING_STALE_AFTER_HOURS = 30;
const HOSTING_FRESHNESS_WINDOW_DAYS = 30;

export const GCP_PRODUCTION_ONLY =
  'Google Cloud spend data is only available in the production staff portal.';

export const GCP_BASIS =
  'Google Cloud invoice month (Pacific time). beforeCredits is usage cost before credits, the figure the Spend overview dashboard shows; credits are separate; afterCredits = beforeCredits + credits.';
export const NOT_FINAL_BASIS = 'So far, not final; credits for this month can still move.';
export const HOSTING_BASIS = 'Invoiced amount for the month of service.';

const PROVIDER_NAMES: Record<string, string> = {
  netactuate: 'NetActuate',
  serverscom: 'Servers.com',
};

const GROSS_SQL = "SUM(IF(cost_type = 'regular', cost, 0))";
const CREDITS_SQL = 'SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c), 0))';
const CURRENT_PACIFIC_DATE_SQL = `CURRENT_DATE('${PACIFIC_TIME_ZONE}')`;

export interface SpendConfig {
  table: string;
  datasourceUid: string;
  grafanaUrl: string;
}

export type BreakdownDimension = 'service' | 'project';

type QueryResult<T> = { rows: T[] } | { error: string };

const pacificDateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: PACIFIC_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function pacificToday(now: Date): { month: string; day: number } {
  const parts = Object.fromEntries(
    pacificDateFormat.formatToParts(now).map((part) => [part.type, part.value])
  );
  return { month: `${parts.year}-${parts.month}`, day: Number(parts.day) };
}

export function currentPacificMonth(now = new Date()): string {
  return pacificToday(now).month;
}

function monthNumber(month: string): number {
  const [year, monthOfYear] = month.split('-').map(Number);
  return year * 12 + monthOfYear - 1;
}

export function shiftMonth(month: string, delta: number): string {
  const shifted = monthNumber(month) + delta;
  const year = Math.floor(shifted / 12);
  const monthOfYear = (shifted % 12) + 1;
  return `${year}-${String(monthOfYear).padStart(2, '0')}`;
}

export function isMonthFinal(month: string, now = new Date()): boolean {
  const today = pacificToday(now);
  if (month >= today.month) return false;
  return !(month === shiftMonth(today.month, -1) && today.day <= FINAL_AFTER_DAY);
}

function assertMonth(month: string): string {
  if (!MONTH_PATTERN.test(month)) throw new Error(`Invalid month: ${month}`);
  return month;
}

export const monthInputSchema = z
  .string()
  .regex(MONTH_PATTERN, 'Use YYYY-MM, e.g. 2026-03')
  .superRefine((month, ctx) => {
    if (!MONTH_PATTERN.test(month)) return;
    const current = currentPacificMonth();
    const back = monthNumber(current) - monthNumber(month);
    if (back < 0) {
      ctx.addIssue({ code: 'custom', message: `${month} is in the future` });
    } else if (back > MAX_MONTHS_BACK) {
      ctx.addIssue({
        code: 'custom',
        message: `${month} is more than ${MAX_MONTHS_BACK} months before ${current}`,
      });
    }
  })
  .optional()
  .describe(
    `Month as YYYY-MM (Pacific time). Defaults to the current month; at most ${MAX_MONTHS_BACK} months back.`
  );

export function isValidBigQueryTable(table: string): boolean {
  return BIGQUERY_TABLE_PATTERN.test(table);
}

function assertTable(table: string): string {
  if (!isValidBigQueryTable(table)) throw new Error('Invalid BigQuery table name');
  return table;
}

function invoiceMonthFilter(month: string): string {
  const valid = assertMonth(month);
  return (
    `_PARTITIONTIME >= TIMESTAMP(DATE_SUB(DATE('${valid}-01'), INTERVAL 1 DAY))` +
    ` AND invoice.month = '${valid.replace('-', '')}'`
  );
}

export function buildGcpTotalSql(table: string, month: string): string {
  return [
    `SELECT ${GROSS_SQL} AS before_credits, ${CREDITS_SQL} AS credits`,
    `FROM \`${assertTable(table)}\``,
    `WHERE ${invoiceMonthFilter(month)}`,
  ].join(' ');
}

export function buildGcpBreakdownSql(
  table: string,
  month: string,
  by: BreakdownDimension,
  top: number
): string {
  if (!Number.isInteger(top) || top < 1 || top > 25) throw new Error(`Invalid top: ${top}`);
  const name = by === 'service' ? 'service.description' : "IFNULL(project.id, 'no project')";
  return [
    'WITH grouped AS (',
    `SELECT ${name} AS name, ${GROSS_SQL} AS before_credits, ${CREDITS_SQL} AS credits`,
    `FROM \`${assertTable(table)}\``,
    `WHERE ${invoiceMonthFilter(month)}`,
    'GROUP BY name',
    '), ranked AS (',
    'SELECT name, before_credits, credits,',
    'ROW_NUMBER() OVER (ORDER BY before_credits DESC, name) AS position',
    'FROM grouped',
    ')',
    'SELECT name, before_credits, credits, position, 0 AS other_count',
    `FROM ranked WHERE position <= ${top}`,
    'UNION ALL',
    'SELECT CAST(NULL AS STRING) AS name, IFNULL(SUM(before_credits), 0) AS before_credits,',
    'IFNULL(SUM(credits), 0) AS credits, 0 AS position, COUNT(*) AS other_count',
    `FROM ranked WHERE position > ${top}`,
    'ORDER BY position',
  ].join(' ');
}

export function buildGcpTrendSql(table: string, months: number): string {
  if (!Number.isInteger(months) || months < 1 || months > 12) {
    throw new Error(`Invalid months: ${months}`);
  }
  const firstMonth = `DATE_SUB(DATE_TRUNC(${CURRENT_PACIFIC_DATE_SQL}, MONTH), INTERVAL ${months} MONTH)`;
  return [
    `SELECT invoice.month AS invoice_month, ${GROSS_SQL} AS before_credits, ${CREDITS_SQL} AS credits`,
    `FROM \`${assertTable(table)}\``,
    `WHERE _PARTITIONTIME >= TIMESTAMP(DATE_SUB(${firstMonth}, INTERVAL 1 DAY))`,
    `AND invoice.month >= FORMAT_DATE('%Y%m', ${firstMonth})`,
    `AND invoice.month < FORMAT_DATE('%Y%m', ${CURRENT_PACIFIC_DATE_SQL})`,
    'GROUP BY invoice_month',
    'ORDER BY invoice_month',
  ].join(' ');
}

export function buildHostingMonthQuery(month: string): string {
  return `sum by (provider) (last_over_time(hosting_invoice_line_amount_usd{period="${assertMonth(month)}"}[2d]))`;
}

export const HOSTING_TREND_QUERY =
  'sum by (provider, period) (last_over_time(hosting_invoice_line_amount_usd[2d]))';

export const HOSTING_FRESHNESS_QUERY = `max(last_over_time(hosting_cost_exporter_last_success_timestamp_seconds[${HOSTING_FRESHNESS_WINDOW_DAYS}d]))`;

export function buildBigQueryPayload(datasourceUid: string, sql: string) {
  return {
    from: 'now-1h',
    to: 'now',
    queries: [
      {
        refId: 'A',
        datasource: { type: 'grafana-bigquery-datasource', uid: datasourceUid },
        editorMode: 'code',
        rawQuery: true,
        format: 1,
        location: 'US',
        rawSql: sql,
      },
    ],
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function toNumber(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function textOf(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  const item = content.find(
    (entry) => typeof entry === 'object' && entry !== null && (entry as any).type === 'text'
  );
  return typeof item?.text === 'string' ? item.text : null;
}

function shorten(message: string): string {
  return message.length > MAX_ERROR_CHARS ? `${message.slice(0, MAX_ERROR_CHARS)}…` : message;
}

function asMessage(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function gcpStructuredError(message: string, forbidden: boolean): { error: string } {
  if (forbidden || ACCESS_ERROR_PATTERN.test(message)) {
    logger.warn('Google Cloud spend query refused', { error: shorten(message) });
    return { error: `${GCP_PRODUCTION_ONLY} (${shorten(message)})` };
  }
  return { error: `Google Cloud spend query failed: ${shorten(message)}` };
}

function gcpRawError(text: string): { error: string } {
  return { error: `Google Cloud spend query failed: ${shorten(text)}` };
}

export function parseBigQueryResult(result: any): QueryResult<Record<string, unknown>> {
  const callError = asMessage(result?.error);
  if (callError) return gcpStructuredError(callError, false);

  const text = textOf(result?.content);
  if (!text) return gcpRawError('empty response');

  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    return gcpRawError(text);
  }

  const response = parsed?.data?.results?.A;
  const status = Number(parsed?.status);
  const forbidden = status === 403 || Number(response?.status) === 403;
  const message =
    asMessage(parsed?.error) ??
    asMessage(response?.error) ??
    asMessage(parsed?.message) ??
    asMessage(parsed?.data?.message);
  if (message || forbidden) return gcpStructuredError(message ?? 'HTTP 403', forbidden);
  if (result?.isError) return gcpRawError(text);
  if (status >= 400) return gcpRawError(`HTTP ${status}`);

  if (!response) return gcpRawError('the response has no query result');
  const frame = Array.isArray(response.frames) ? response.frames[0] : undefined;
  if (!frame) return gcpRawError('the query result has no data frame');

  const names: unknown[] = Array.isArray(frame.schema?.fields)
    ? frame.schema.fields.map((field: any) => field?.name)
    : [];
  const columns: unknown[][] = Array.isArray(frame.data?.values) ? frame.data.values : [];

  let rowCount = 0;
  for (const column of columns) {
    if (Array.isArray(column)) rowCount = Math.max(rowCount, column.length);
  }

  const rows: Record<string, unknown>[] = [];
  for (let index = 0; index < rowCount; index++) {
    const row: Record<string, unknown> = {};
    names.forEach((name, column) => {
      if (typeof name === 'string') row[name] = columns[column]?.[index] ?? null;
    });
    rows.push(row);
  }
  return { rows };
}

interface VectorSample {
  metric: Record<string, string>;
  value: number;
}

export function parseVmVector(
  result: any,
  label = 'Hosting spend query'
): QueryResult<VectorSample> {
  const failed = (message: string) => ({ error: `${label} failed: ${shorten(message)}` });

  const callError = asMessage(result?.error);
  if (callError) return failed(callError);

  const text = textOf(result?.content);
  if (!text) return failed('empty response');
  if (result?.isError) return failed(text);

  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failed(text);
  }

  if (parsed?.status !== 'success') return failed(asMessage(parsed?.error) ?? 'unknown error');

  const series: unknown[] = Array.isArray(parsed?.data?.result) ? parsed.data.result : [];
  return {
    rows: series.map((entry: any) => ({
      metric: entry?.metric ?? {},
      value: toNumber(Array.isArray(entry?.value) ? entry.value[1] : undefined),
    })),
  };
}

export type HostingFreshness =
  | { state: 'fresh'; lastSuccessAt: Date }
  | { state: 'stale'; lastSuccessAt: Date | null }
  | { state: 'unknown'; error: string };

function parseHostingLastSuccess(
  result: QueryResult<VectorSample>
): { lastSuccessAt: Date | null } | { error: string } {
  if ('error' in result) return { error: result.error };
  const seconds = result.rows[0]?.value ?? 0;
  return { lastSuccessAt: seconds > 0 ? new Date(seconds * 1000) : null };
}

export function isHostingDataStale(lastSuccessAt: Date | null, now = new Date()): boolean {
  if (!lastSuccessAt) return true;
  return now.getTime() - lastSuccessAt.getTime() > HOSTING_STALE_AFTER_HOURS * 60 * 60 * 1000;
}

export function checkHostingFreshness(
  result: QueryResult<VectorSample>,
  now = new Date()
): HostingFreshness {
  const parsed = parseHostingLastSuccess(result);
  if ('error' in parsed) return { state: 'unknown', error: parsed.error };
  if (!parsed.lastSuccessAt || isHostingDataStale(parsed.lastSuccessAt, now)) {
    return { state: 'stale', lastSuccessAt: parsed.lastSuccessAt };
  }
  return { state: 'fresh', lastSuccessAt: parsed.lastSuccessAt };
}

function lastRunText(lastSuccessAt: Date | null): string {
  return lastSuccessAt
    ? `the hosting cost exporter last succeeded at ${lastSuccessAt.toISOString()}`
    : `there is no record of a successful hosting cost exporter run in the last ${HOSTING_FRESHNESS_WINDOW_DAYS} days`;
}

function hostingStaleNote(lastSuccessAt: Date | null): string {
  return `Hosting data may be out of date or incomplete: ${lastRunText(lastSuccessAt)}. Check the dashboard.`;
}

const HOSTING_FRESHNESS_UNKNOWN_NOTE =
  'Could not check whether hosting data is up to date. Check the dashboard.';

function freshnessFields(freshness: HostingFreshness) {
  if (freshness.state === 'stale') {
    return { stale: true, lastSuccessfulRun: freshness.lastSuccessAt?.toISOString() ?? null };
  }
  if (freshness.state === 'unknown') {
    return { freshnessUnknown: true, freshnessError: freshness.error };
  }
  return {};
}

function hostingSpendNote(freshness: HostingFreshness, month: string, empty: boolean) {
  if (freshness.state === 'fresh') {
    return empty ? `No hosting invoice lines recorded for ${month} yet.` : undefined;
  }
  if (freshness.state === 'stale') {
    const note = hostingStaleNote(freshness.lastSuccessAt);
    return empty
      ? `No hosting data was returned for ${month}. This does not mean hosting cost nothing. ${note}`
      : note;
  }
  return empty
    ? `No hosting data was returned for ${month}, and it could not be checked whether hosting data is up to date, so this may be missing data rather than no invoice lines. Check the dashboard.`
    : HOSTING_FRESHNESS_UNKNOWN_NOTE;
}

function hostingTrendBasis(freshness: HostingFreshness): string {
  if (freshness.state === 'fresh') {
    return `${HOSTING_BASIS} A null hosting entry means no invoice lines are recorded for that month.`;
  }
  const reason =
    freshness.state === 'stale'
      ? hostingStaleNote(freshness.lastSuccessAt)
      : HOSTING_FRESHNESS_UNKNOWN_NOTE;
  return `${HOSTING_BASIS} ${reason} A null hosting entry may mean missing data, not that no invoice lines exist.`;
}

export function providerDisplayName(provider: string): string {
  return PROVIDER_NAMES[provider] ?? provider;
}

function noGcpData(month: string): string {
  return `No Google Cloud billing data recorded for ${month}.`;
}

function isMissing(value: unknown): boolean {
  return value === null || value === undefined;
}

function gcpBasis(final: boolean): string {
  return final ? GCP_BASIS : `${GCP_BASIS} ${NOT_FINAL_BASIS}`;
}

interface GcpMonthTotals {
  month: string;
  beforeCredits: number;
  credits: number;
}

interface HostingProviderAmount {
  provider: string;
  name: string;
  amount: number;
}

export interface TrendMonth {
  month: string;
  final: boolean;
  gcpBeforeCredits: number | null;
  gcpCredits: number | null;
  hosting: Record<string, number> | null;
  hostingTotal: number | null;
}

export function completedMonths(count: number, now = new Date()): string[] {
  const current = currentPacificMonth(now);
  return Array.from({ length: count }, (_, index) => shiftMonth(current, index - count));
}

export function mergeTrend(
  months: string[],
  gcp: GcpMonthTotals[] | null,
  hosting: Array<{ provider: string; period: string; amount: number }> | null,
  now = new Date()
): TrendMonth[] {
  return months.map((month) => {
    const gcpMonth = gcp?.find((row) => row.month === month);
    const hostingRows = hosting?.filter((row) => row.period === month) ?? [];
    const hostingByProvider: Record<string, number> = {};
    for (const row of hostingRows) {
      const name = providerDisplayName(row.provider);
      hostingByProvider[name] = round2((hostingByProvider[name] ?? 0) + row.amount);
    }
    return {
      month,
      final: isMonthFinal(month, now),
      gcpBeforeCredits: gcpMonth ? round2(gcpMonth.beforeCredits) : null,
      gcpCredits: gcpMonth ? round2(gcpMonth.credits) : null,
      hosting: hostingRows.length ? hostingByProvider : null,
      hostingTotal: hostingRows.length
        ? round2(Object.values(hostingByProvider).reduce((sum, amount) => sum + amount, 0))
        : null,
    };
  });
}

let warnedInvalidTable = false;

export function resolveSpendConfig(): SpendConfig | null {
  const { mcpUrl, mcpApiKey, spendBqTable, spendBqDatasourceUid, spendGrafanaUrl } = env;
  if (!mcpUrl || !mcpApiKey || !spendBqTable || !spendBqDatasourceUid || !spendGrafanaUrl) {
    return null;
  }
  if (!isValidBigQueryTable(spendBqTable)) {
    if (!warnedInvalidTable) {
      logger.warn('SPEND_BQ_TABLE is not a project.dataset.table name; spend tools are off');
      warnedInvalidTable = true;
    }
    return null;
  }
  return {
    table: spendBqTable,
    datasourceUid: spendBqDatasourceUid,
    grafanaUrl: spendGrafanaUrl.replace(/\/+$/, ''),
  };
}

export function spendDashboardUrls(grafanaUrl: string) {
  return {
    overview: (month?: string) =>
      month
        ? `${grafanaUrl}/d/spend-overview?var-period=${month}`
        : `${grafanaUrl}/d/spend-overview`,
    gcp: () => `${grafanaUrl}/d/gcp-spend`,
    hosting: (month: string) => `${grafanaUrl}/d/hosting-spend?var-period=${month}`,
  };
}

const SPEND_TOOL_GUIDANCE =
  ' Use the spend tools for any infrastructure, cloud or hosting spend or cost question; never write SQL or MetricsQL for spend.' +
  ' Always say which figure you quote (before or after credits) and whether the month is final, and link the dashboard.' +
  ' For anything these tools cannot answer, point to the dashboard instead of writing a query.';

export function createSpendTools(config = resolveSpendConfig()): ToolSet {
  return config ? buildSpendTools(config) : {};
}

function buildSpendTools(config: SpendConfig) {
  const dashboards = spendDashboardUrls(config.grafanaUrl);

  const queryBigQuery = async (sql: string) =>
    parseBigQueryResult(
      await callGrafanaMcpTool('grafana-mcp-server__grafana_api_request', {
        endpoint: '/api/ds/query',
        method: 'POST',
        body: JSON.stringify(buildBigQueryPayload(config.datasourceUid, sql)),
      })
    );

  const queryVm = async (query: string, label?: string) =>
    parseVmVector(await callMcpTool('victoria-metrics-mcp-server__query', { query }), label);

  const queryHostingFreshness = async () =>
    checkHostingFreshness(await queryVm(HOSTING_FRESHNESS_QUERY, 'Hosting freshness query'));

  return {
    getGcpSpend: tool({
      description:
        'Google Cloud spend for one invoice month: before credits, credits and after credits, from the billing export.' +
        SPEND_TOOL_GUIDANCE,
      inputSchema: z.object({ month: monthInputSchema }),
      execute: async ({ month: input }: { month?: string }) => {
        const month = input ?? currentPacificMonth();
        const final = isMonthFinal(month);
        const result = await queryBigQuery(buildGcpTotalSql(config.table, month));
        if ('error' in result)
          return { month, error: result.error, dashboardUrl: dashboards.overview(month) };

        const row = result.rows[0] ?? {};
        if (isMissing(row.before_credits) && isMissing(row.credits)) {
          return { month, final, note: noGcpData(month), dashboardUrl: dashboards.overview(month) };
        }
        const beforeCredits = round2(toNumber(row.before_credits));
        const credits = round2(toNumber(row.credits));
        return {
          month,
          final,
          beforeCredits,
          credits,
          afterCredits: round2(beforeCredits + credits),
          basis: gcpBasis(final),
          dashboardUrl: dashboards.overview(month),
        };
      },
    }),

    getGcpSpendBreakdown: tool({
      description:
        'Google Cloud spend for one invoice month split by service or by project, largest first, with the remainder and the month total.' +
        SPEND_TOOL_GUIDANCE,
      inputSchema: z.object({
        month: monthInputSchema,
        by: z.enum(['service', 'project']).describe('Split by Google Cloud service or by project'),
        top: z
          .number()
          .int()
          .min(1)
          .max(25)
          .default(10)
          .describe('How many of the largest items to list (default 10)'),
      }),
      execute: async ({
        month: input,
        by,
        top,
      }: {
        month?: string;
        by: BreakdownDimension;
        top: number;
      }) => {
        const month = input ?? currentPacificMonth();
        const final = isMonthFinal(month);
        const result = await queryBigQuery(buildGcpBreakdownSql(config.table, month, by, top));
        if ('error' in result)
          return { month, by, error: result.error, dashboardUrl: dashboards.gcp() };

        const items = result.rows
          .filter((row) => toNumber(row.position) > 0)
          .map((row) => ({
            name: String(row.name ?? (by === 'project' ? 'no project' : 'unknown')),
            beforeCredits: round2(toNumber(row.before_credits)),
            credits: round2(toNumber(row.credits)),
          }));
        const otherRow = result.rows.find((row) => toNumber(row.position) === 0);
        const other = {
          count: toNumber(otherRow?.other_count),
          beforeCredits: round2(toNumber(otherRow?.before_credits)),
          credits: round2(toNumber(otherRow?.credits)),
        };
        if (!items.length && !other.count) {
          return { month, final, by, note: noGcpData(month), dashboardUrl: dashboards.gcp() };
        }
        const totalBefore = round2(
          items.reduce((sum, item) => sum + item.beforeCredits, other.beforeCredits)
        );
        const totalCredits = round2(items.reduce((sum, item) => sum + item.credits, other.credits));

        return {
          month,
          final,
          by,
          items,
          other,
          total: {
            beforeCredits: totalBefore,
            credits: totalCredits,
            afterCredits: round2(totalBefore + totalCredits),
          },
          basis: gcpBasis(final),
          dashboardUrl: dashboards.gcp(),
        };
      },
    }),

    getHostingSpend: tool({
      description:
        'Edge hosting spend (NetActuate, Servers.com) for one month of service, per provider and in total, from invoice lines.' +
        SPEND_TOOL_GUIDANCE,
      inputSchema: z.object({ month: monthInputSchema }),
      execute: async ({ month: input }: { month?: string }) => {
        const month = input ?? currentPacificMonth();
        const dashboardUrl = dashboards.hosting(month);
        const [result, freshness] = await Promise.all([
          queryVm(buildHostingMonthQuery(month)),
          queryHostingFreshness(),
        ]);
        if ('error' in result) return { month, error: result.error, dashboardUrl };

        const providers: HostingProviderAmount[] = result.rows
          .map((row) => ({
            provider: row.metric.provider ?? 'unknown',
            name: providerDisplayName(row.metric.provider ?? 'unknown'),
            amount: round2(row.value),
          }))
          .sort((a, b) => b.amount - a.amount);
        const empty = !providers.length;
        const note = hostingSpendNote(freshness, month, empty);

        return {
          month,
          providers,
          ...(empty
            ? {}
            : { total: round2(providers.reduce((sum, provider) => sum + provider.amount, 0)) }),
          ...freshnessFields(freshness),
          ...(note ? { note } : {}),
          basis: HOSTING_BASIS,
          dashboardUrl,
        };
      },
    }),

    getSpendTrend: tool({
      description:
        'Month-by-month infrastructure spend for the last completed months: Google Cloud before credits and credits, and hosting per provider.' +
        SPEND_TOOL_GUIDANCE,
      inputSchema: z.object({
        months: z
          .number()
          .int()
          .min(1)
          .max(12)
          .default(6)
          .describe('How many completed months to include (default 6)'),
      }),
      execute: async ({ months: count }: { months: number }) => {
        const months = completedMonths(count);
        const [gcpResult, hostingResult, freshness] = await Promise.all([
          queryBigQuery(buildGcpTrendSql(config.table, count)),
          queryVm(HOSTING_TREND_QUERY),
          queryHostingFreshness(),
        ]);

        const gcp =
          'error' in gcpResult
            ? null
            : gcpResult.rows.map((row) => {
                const invoiceMonth = String(row.invoice_month ?? '');
                return {
                  month: `${invoiceMonth.slice(0, 4)}-${invoiceMonth.slice(4, 6)}`,
                  beforeCredits: toNumber(row.before_credits),
                  credits: toNumber(row.credits),
                };
              });
        const hosting =
          'error' in hostingResult
            ? null
            : hostingResult.rows.map((row) => ({
                provider: row.metric.provider ?? 'unknown',
                period: row.metric.period ?? '',
                amount: row.value,
              }));

        return {
          months: mergeTrend(months, gcp, hosting),
          basis: {
            gcp: `${GCP_BASIS} Completed invoice months only; a month marked final: false can still move. A null Google Cloud figure means no billing data is recorded for that month, or gcpError says why it could not be read.`,
            hosting: hostingTrendBasis(freshness),
          },
          ...freshnessFields(freshness),
          ...('error' in gcpResult ? { gcpError: gcpResult.error } : {}),
          ...('error' in hostingResult ? { hostingError: hostingResult.error } : {}),
          dashboardUrl: dashboards.overview(),
        };
      },
    }),
  };
}
