import {
  GCP_PRODUCTION_ONLY,
  HOSTING_FRESHNESS_QUERY,
  buildGcpBreakdownSql,
  buildGcpTotalSql,
  buildGcpTrendSql,
  buildHostingMonthQuery,
  checkHostingFreshness,
  createSpendTools,
  isHostingDataStale,
  isMonthFinal,
  isValidBigQueryTable,
  mergeTrend,
  monthInputSchema,
  parseBigQueryResult,
  parseVmVector,
  resolveSpendConfig,
} from './spend-tools';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { callGrafanaMcpTool, callMcpTool, env, warn } = vi.hoisted(() => ({
  callGrafanaMcpTool: vi.fn(),
  callMcpTool: vi.fn(),
  env: {} as Record<string, string | undefined>,
  warn: vi.fn(),
}));

vi.mock('./mcp-client', () => ({ callGrafanaMcpTool, callMcpTool }));
vi.mock('@/utils/config/env.server', () => ({ env }));
vi.mock('@/utils/logger', () => ({ logger: { warn, error: vi.fn(), info: vi.fn() } }));

const TABLE = 'example-project.billing.export_table';
const config = {
  table: TABLE,
  datasourceUid: 'bq-uid',
  grafanaUrl: 'https://grafana.example.test',
};

const fullEnv = {
  mcpUrl: 'https://mcp.example.test',
  mcpApiKey: 'key',
  spendBqTable: TABLE,
  spendBqDatasourceUid: 'bq-uid',
  spendGrafanaUrl: 'https://grafana.example.test/',
};

const options = { toolCallId: 'call-1', messages: [], context: {} };

const run = async (name: string, input: object) => {
  const tools = createSpendTools(config);
  const tool = tools[name] as unknown as {
    inputSchema: { parse: (value: unknown) => unknown };
    execute: (input: unknown, options: unknown) => Promise<any>;
  };
  return tool.execute(tool.inputSchema.parse(input), options);
};

const text = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

const frame = (fields: string[], values: unknown[][]) =>
  text({
    status: 200,
    headers: {},
    data: {
      results: {
        A: {
          status: 200,
          frames: [{ schema: { fields: fields.map((name) => ({ name })) }, data: { values } }],
        },
      },
    },
  });

const vector = (result: Array<{ metric: Record<string, string>; value: string }>) =>
  text({
    status: 'success',
    data: {
      resultType: 'vector',
      result: result.map(({ metric, value }) => ({ metric, value: [1700000000, value] })),
    },
  });

const lastSuccess = (iso: string) =>
  vector([{ metric: {}, value: String(new Date(iso).getTime() / 1000) }]);

const FRESH_RUN = '2026-11-20T04:17:00.000Z';
const STALE_RUN = '2026-11-18T04:17:00.000Z';

const vmReturns = (data: unknown, freshness: unknown = lastSuccess(FRESH_RUN)) =>
  callMcpTool.mockImplementation(async (_name: string, args: { query: string }) =>
    args.query === HOSTING_FRESHNESS_QUERY ? freshness : data
  );

const sentSql = (call = 0) =>
  JSON.parse(callGrafanaMcpTool.mock.calls[call][1].body).queries[0].rawSql as string;

beforeEach(() => {
  callGrafanaMcpTool.mockReset();
  callMcpTool.mockReset();
  warn.mockReset();
  for (const key of Object.keys(env)) delete env[key];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('month input', () => {
  it('accepts a month within 18 months and leaves an empty month to the default', () => {
    expect(monthInputSchema.parse('2026-11')).toBe('2026-11');
    expect(monthInputSchema.parse('2025-05')).toBe('2025-05');
    expect(monthInputSchema.parse(undefined)).toBeUndefined();
  });

  it.each(['2026-12', '2025-04', '2026-13', '2026-1', '2026-11-01', "2026-11' OR 1=1"])(
    'rejects %s',
    (month) => {
      expect(monthInputSchema.safeParse(month).success).toBe(false);
    }
  );

  it('defaults to the current Pacific month, not the UTC one', async () => {
    vi.setSystemTime(new Date('2026-12-01T05:00:00Z'));
    callGrafanaMcpTool.mockResolvedValue(frame(['before_credits', 'credits'], [[100], [-10]]));
    const result = await run('getGcpSpend', {});
    expect(result.month).toBe('2026-11');
    expect(sentSql()).toContain("invoice.month = '202611'");
  });
});

describe('isMonthFinal', () => {
  it('treats the current month and the previous one in its first 5 days as not final', () => {
    vi.setSystemTime(new Date('2026-12-05T20:00:00Z'));
    expect(isMonthFinal('2026-12')).toBe(false);
    expect(isMonthFinal('2026-11')).toBe(false);
    expect(isMonthFinal('2026-10')).toBe(true);
    vi.setSystemTime(new Date('2026-12-06T20:00:00Z'));
    expect(isMonthFinal('2026-11')).toBe(true);
  });
});

describe('query builders', () => {
  it('filters one invoice month by partition and invoice month', () => {
    const sql = buildGcpTotalSql(TABLE, '2026-03');
    expect(sql).toContain(`FROM \`${TABLE}\``);
    expect(sql).toContain(
      "_PARTITIONTIME >= TIMESTAMP(DATE_SUB(DATE('2026-03-01'), INTERVAL 1 DAY))"
    );
    expect(sql).toContain("invoice.month = '202603'");
    expect(sql).toContain("SUM(IF(cost_type = 'regular', cost, 0))");
    expect(sql).toContain('SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c), 0))');
  });

  it('refuses a month or table that was not validated', () => {
    expect(() => buildGcpTotalSql(TABLE, "2026-03' --")).toThrow();
    expect(() => buildGcpTotalSql('a.b.c`; DROP', '2026-03')).toThrow();
    expect(() => buildGcpBreakdownSql(TABLE, '2026-03', 'service', 26)).toThrow();
    expect(() => buildGcpTrendSql(TABLE, 13)).toThrow();
    expect(() => buildHostingMonthQuery('2026-3')).toThrow();
  });

  it('builds the breakdown with a limit, a remainder and the month filter', () => {
    const sql = buildGcpBreakdownSql(TABLE, '2026-03', 'project', 5);
    expect(sql).toContain("IFNULL(project.id, 'no project') AS name");
    expect(sql).toContain('position <= 5');
    expect(sql).toContain('position > 5');
    expect(sql).toContain("invoice.month = '202603'");
    expect(buildGcpBreakdownSql(TABLE, '2026-03', 'service', 5)).toContain(
      'service.description AS name'
    );
  });

  it('limits the trend to completed Pacific months with a partition filter', () => {
    const sql = buildGcpTrendSql(TABLE, 6);
    expect(sql).toContain(
      "_PARTITIONTIME >= TIMESTAMP(DATE_SUB(DATE_SUB(DATE_TRUNC(CURRENT_DATE('America/Los_Angeles'), MONTH), INTERVAL 6 MONTH), INTERVAL 1 DAY))"
    );
    expect(sql).toContain(
      "invoice.month < FORMAT_DATE('%Y%m', CURRENT_DATE('America/Los_Angeles'))"
    );
  });

  it('reads the newest exporter success over 30 days', () => {
    expect(HOSTING_FRESHNESS_QUERY).toBe(
      'max(last_over_time(hosting_cost_exporter_last_success_timestamp_seconds[30d]))'
    );
  });

  it('reads hosting amounts for one period over two days', () => {
    expect(buildHostingMonthQuery('2026-10')).toBe(
      'sum by (provider) (last_over_time(hosting_invoice_line_amount_usd{period="2026-10"}[2d]))'
    );
  });
});

describe('isValidBigQueryTable', () => {
  it.each([
    ['example-project.billing.export_table', true],
    ['billing.export_table', false],
    ['example-project.billing.export-table', false],
    ['example.project.billing.table', false],
    ['example-project.billing.export_table`', false],
    ['example-project.billing.export table', false],
  ])('%s is %s', (table, valid) => {
    expect(isValidBigQueryTable(table)).toBe(valid);
  });
});

describe('parseBigQueryResult', () => {
  it('turns column-major frames into rows', () => {
    expect(
      parseBigQueryResult(
        frame(
          ['name', 'before_credits'],
          [
            ['compute', 'storage'],
            [100, 50.5],
          ]
        )
      )
    ).toEqual({
      rows: [
        { name: 'compute', before_credits: 100 },
        { name: 'storage', before_credits: 50.5 },
      ],
    });
  });

  it('keeps an empty frame as no rows', () => {
    expect(parseBigQueryResult(frame(['before_credits'], [[]]))).toEqual({ rows: [] });
  });

  it.each([
    ['no query result', { status: 200, data: { results: {} } }],
    ['no data frame', { status: 200, data: { results: { A: { status: 200 } } } }],
    ['empty frames', { status: 200, data: { results: { A: { status: 200, frames: [] } } } }],
  ])('reports a response with %s as an error, not as zero', (_, body) => {
    expect(parseBigQueryResult(text(body))).toEqual({
      error: expect.stringMatching(/^Google Cloud spend query failed: /),
    });
  });

  it.each([
    ['Access Denied: Table example-project:billing.export_table: User does not have permission'],
    ['Not found: Dataset example-project:billing was not found in location US'],
    ['Not found: Table example-project:billing.export_table was not found in location US'],
  ])('says spend is production-only for "%s" and keeps the error', (error) => {
    expect(
      parseBigQueryResult(text({ status: 400, data: { results: { A: { error, status: 500 } } } }))
    ).toEqual({ error: `${GCP_PRODUCTION_ONLY} (${error})` });
    expect(warn).toHaveBeenCalledWith('Google Cloud spend query refused', { error });
  });

  it('says spend is production-only for a 403 status', () => {
    expect(parseBigQueryResult(text({ status: 403, data: { message: 'forbidden' } }))).toEqual({
      error: `${GCP_PRODUCTION_ONLY} (forbidden)`,
    });
    expect(
      parseBigQueryResult(text({ status: 200, data: { results: { A: { status: 403 } } } }))
    ).toEqual({ error: `${GCP_PRODUCTION_ONLY} (HTTP 403)` });
  });

  it('does not read access errors into a raw body or a stray 403', () => {
    expect(
      parseBigQueryResult({ content: [{ type: 'text', text: 'Access Denied by proxy' }] })
    ).toEqual({ error: 'Google Cloud spend query failed: Access Denied by proxy' });
    expect(parseBigQueryResult(text({ error: 'Error 403 rows exceeded' }))).toEqual({
      error: 'Google Cloud spend query failed: Error 403 rows exceeded',
    });
  });

  it("reads Grafana's message on a failed request", () => {
    expect(parseBigQueryResult(text({ status: 404, message: 'data source not found' }))).toEqual({
      error: 'Google Cloud spend query failed: data source not found',
    });
    expect(
      parseBigQueryResult(text({ status: 404, data: { message: 'data source not found' } }))
    ).toEqual({ error: 'Google Cloud spend query failed: data source not found' });
  });

  it('reports other errors briefly', () => {
    expect(parseBigQueryResult(text({ error: 'Syntax error at [1:1]' }))).toEqual({
      error: 'Google Cloud spend query failed: Syntax error at [1:1]',
    });
    expect(parseBigQueryResult({ error: 'Grafana MCP is not configured or unreachable' })).toEqual({
      error: 'Google Cloud spend query failed: Grafana MCP is not configured or unreachable',
    });
  });
});

describe('parseVmVector', () => {
  it('reads labels and values', () => {
    expect(
      parseVmVector(vector([{ metric: { provider: 'netactuate' }, value: '123.45' }]))
    ).toEqual({ rows: [{ metric: { provider: 'netactuate' }, value: 123.45 }] });
  });

  it('reports a failed query', () => {
    expect(parseVmVector(text({ status: 'error', error: 'bad query' }))).toEqual({
      error: 'Hosting spend query failed: bad query',
    });
    expect(parseVmVector({ error: 'unreachable' }, 'Hosting freshness query')).toEqual({
      error: 'Hosting freshness query failed: unreachable',
    });
  });
});

describe('hosting freshness', () => {
  it('is stale after 30 hours without a successful run, or with none at all', () => {
    const now = new Date('2026-11-20T12:00:00Z');
    expect(isHostingDataStale(new Date('2026-11-19T07:00:00Z'), now)).toBe(false);
    expect(isHostingDataStale(new Date('2026-11-19T06:00:00Z'), now)).toBe(false);
    expect(isHostingDataStale(new Date('2026-11-19T05:59:00Z'), now)).toBe(true);
    expect(isHostingDataStale(null, now)).toBe(true);
  });

  it('reads the success time, a missing sample, and a failed query', () => {
    expect(checkHostingFreshness(parseVmVector(lastSuccess(FRESH_RUN)))).toEqual({
      state: 'fresh',
      lastSuccessAt: new Date(FRESH_RUN),
    });
    expect(checkHostingFreshness(parseVmVector(lastSuccess(STALE_RUN)))).toEqual({
      state: 'stale',
      lastSuccessAt: new Date(STALE_RUN),
    });
    expect(checkHostingFreshness(parseVmVector(vector([])))).toEqual({
      state: 'stale',
      lastSuccessAt: null,
    });
    expect(checkHostingFreshness({ error: 'boom' })).toEqual({ state: 'unknown', error: 'boom' });
  });
});

describe('getGcpSpend', () => {
  it('reports before credits, credits and after credits for the month', async () => {
    callGrafanaMcpTool.mockResolvedValue(
      frame(['before_credits', 'credits'], [[100.004], [-20.001]])
    );
    const result = await run('getGcpSpend', { month: '2026-09' });

    expect(callGrafanaMcpTool).toHaveBeenCalledWith('grafana-mcp-server__grafana_api_request', {
      endpoint: '/api/ds/query',
      method: 'POST',
      body: expect.any(String),
    });
    const payload = JSON.parse(callGrafanaMcpTool.mock.calls[0][1].body);
    expect(payload.queries[0]).toMatchObject({
      refId: 'A',
      datasource: { type: 'grafana-bigquery-datasource', uid: 'bq-uid' },
      rawQuery: true,
      format: 1,
    });
    expect(sentSql()).toContain("invoice.month = '202609'");
    expect(result).toEqual({
      month: '2026-09',
      final: true,
      beforeCredits: 100,
      credits: -20,
      afterCredits: 80,
      basis: expect.stringContaining('before credits'),
      dashboardUrl: 'https://grafana.example.test/d/spend-overview?var-period=2026-09',
    });
  });

  it('marks the current month as not final', async () => {
    callGrafanaMcpTool.mockResolvedValue(frame(['before_credits', 'credits'], [[10], [0]]));
    const result = await run('getGcpSpend', {});
    expect(result).toMatchObject({ month: '2026-11', final: false, beforeCredits: 10 });
    expect(result.basis).toContain('not final');
  });

  it('says there is no billing data rather than reporting zero', async () => {
    callGrafanaMcpTool.mockResolvedValue(frame(['before_credits', 'credits'], [[null], [null]]));
    const result = await run('getGcpSpend', { month: '2026-09' });
    expect(result.beforeCredits).toBeUndefined();
    expect(result.note).toBe('No Google Cloud billing data recorded for 2026-09.');
  });

  it('makes the shown figures add up', async () => {
    callGrafanaMcpTool.mockResolvedValue(frame(['before_credits', 'credits'], [[0.005], [0.005]]));
    const result = await run('getGcpSpend', { month: '2026-09' });
    expect(result).toMatchObject({ beforeCredits: 0.01, credits: 0.01, afterCredits: 0.02 });
  });

  it('says spend is production-only when BigQuery refuses access', async () => {
    callGrafanaMcpTool.mockResolvedValue(text({ status: 403, error: 'Access Denied' }));
    const result = await run('getGcpSpend', { month: '2026-09' });
    expect(result.error).toBe(`${GCP_PRODUCTION_ONLY} (Access Denied)`);
  });
});

describe('getGcpSpendBreakdown', () => {
  it('lists the top items with the remainder and the month total', async () => {
    callGrafanaMcpTool.mockResolvedValue(
      frame(
        ['name', 'before_credits', 'credits', 'position', 'other_count'],
        [
          [null, 'project-a', 'no project'],
          [30, 100, 50],
          [-3, -10, 0],
          [0, 1, 2],
          [4, 0, 0],
        ]
      )
    );
    const result = await run('getGcpSpendBreakdown', { month: '2026-09', by: 'project', top: 2 });
    expect(sentSql()).toContain('position <= 2');
    expect(result).toMatchObject({
      by: 'project',
      items: [
        { name: 'project-a', beforeCredits: 100, credits: -10 },
        { name: 'no project', beforeCredits: 50, credits: 0 },
      ],
      other: { count: 4, beforeCredits: 30, credits: -3 },
      total: { beforeCredits: 180, credits: -13, afterCredits: 167 },
      dashboardUrl: 'https://grafana.example.test/d/gcp-spend',
    });
  });

  it('totals the rounded figures it shows', async () => {
    callGrafanaMcpTool.mockResolvedValue(
      frame(
        ['name', 'before_credits', 'credits', 'position', 'other_count'],
        [
          [null, 'a', 'b'],
          [0.004, 1.004, 1.004],
          [0, 0, 0],
          [0, 1, 2],
          [1, 0, 0],
        ]
      )
    );
    const result = await run('getGcpSpendBreakdown', { month: '2026-09', by: 'service', top: 2 });
    expect(result.total.beforeCredits).toBe(2);
  });

  it('says there is no billing data for an empty month', async () => {
    callGrafanaMcpTool.mockResolvedValue(
      frame(
        ['name', 'before_credits', 'credits', 'position', 'other_count'],
        [[null], [0], [0], [0], [0]]
      )
    );
    const result = await run('getGcpSpendBreakdown', { month: '2026-09', by: 'service' });
    expect(result.items).toBeUndefined();
    expect(result.note).toBe('No Google Cloud billing data recorded for 2026-09.');
  });
});

describe('getHostingSpend', () => {
  const twoProviders = vector([
    { metric: { provider: 'netactuate' }, value: '100.00' },
    { metric: { provider: 'serverscom' }, value: '250.5' },
  ]);

  it('reports each provider and the total', async () => {
    vmReturns(twoProviders);
    const result = await run('getHostingSpend', { month: '2026-10' });
    expect(callMcpTool).toHaveBeenCalledWith('victoria-metrics-mcp-server__query', {
      query: buildHostingMonthQuery('2026-10'),
    });
    expect(callMcpTool).toHaveBeenCalledWith('victoria-metrics-mcp-server__query', {
      query: HOSTING_FRESHNESS_QUERY,
    });
    expect(result).toEqual({
      month: '2026-10',
      providers: [
        { provider: 'serverscom', name: 'Servers.com', amount: 250.5 },
        { provider: 'netactuate', name: 'NetActuate', amount: 100 },
      ],
      total: 350.5,
      basis: 'Invoiced amount for the month of service.',
      dashboardUrl: 'https://grafana.example.test/d/hosting-spend?var-period=2026-10',
    });
  });

  it('says when no invoice lines are recorded for the month', async () => {
    vmReturns(vector([]));
    const result = await run('getHostingSpend', { month: '2026-11' });
    expect(result).toEqual({
      month: '2026-11',
      providers: [],
      note: 'No hosting invoice lines recorded for 2026-11 yet.',
      basis: 'Invoiced amount for the month of service.',
      dashboardUrl: 'https://grafana.example.test/d/hosting-spend?var-period=2026-11',
    });
  });

  it('keeps the figures but flags them when the exporter has not succeeded lately', async () => {
    vmReturns(twoProviders, lastSuccess(STALE_RUN));
    const result = await run('getHostingSpend', { month: '2026-10' });
    expect(result).toMatchObject({
      total: 350.5,
      stale: true,
      lastSuccessfulRun: STALE_RUN,
      note: `Hosting data may be out of date or incomplete: the hosting cost exporter last succeeded at ${STALE_RUN}. Check the dashboard.`,
    });
  });

  it('does not read an empty month as no cost when the data is stale', async () => {
    vmReturns(vector([]), lastSuccess(STALE_RUN));
    const result = await run('getHostingSpend', { month: '2026-11' });
    expect(result.total).toBeUndefined();
    expect(result).toMatchObject({ stale: true, lastSuccessfulRun: STALE_RUN });
    expect(result.note).toBe(
      `No hosting data was returned for 2026-11. This does not mean hosting cost nothing. Hosting data may be out of date or incomplete: the hosting cost exporter last succeeded at ${STALE_RUN}. Check the dashboard.`
    );
    expect(result.note).not.toContain('No hosting invoice lines recorded');
  });

  it('treats no recorded exporter success as stale', async () => {
    vmReturns(vector([]), vector([]));
    const result = await run('getHostingSpend', { month: '2026-11' });
    expect(result).toMatchObject({ stale: true, lastSuccessfulRun: null });
    expect(result.note).toContain('does not mean hosting cost nothing');
    expect(result.note).toContain(
      'there is no record of a successful hosting cost exporter run in the last 30 days'
    );
  });

  it('still returns the figures when freshness cannot be checked', async () => {
    vmReturns(twoProviders, { error: 'MCP tool call failed: timeout' });
    const result = await run('getHostingSpend', { month: '2026-10' });
    expect(result).toMatchObject({
      total: 350.5,
      freshnessUnknown: true,
      freshnessError: 'Hosting freshness query failed: MCP tool call failed: timeout',
      note: 'Could not check whether hosting data is up to date. Check the dashboard.',
    });
    expect(result.stale).toBeUndefined();
    expect(result.error).toBeUndefined();
  });

  it('does not claim no invoice lines when the month is empty and freshness is unknown', async () => {
    vmReturns(vector([]), { error: 'unreachable' });
    const result = await run('getHostingSpend', { month: '2026-11' });
    expect(result.freshnessUnknown).toBe(true);
    expect(result.note).toBe(
      'No hosting data was returned for 2026-11, and it could not be checked whether hosting data is up to date, so this may be missing data rather than no invoice lines. Check the dashboard.'
    );
  });

  it('reports a failed hosting query as an error, not as zero', async () => {
    vmReturns(text({ status: 'error', error: 'bad query' }));
    const result = await run('getHostingSpend', { month: '2026-10' });
    expect(result).toEqual({
      month: '2026-10',
      error: 'Hosting spend query failed: bad query',
      dashboardUrl: 'https://grafana.example.test/d/hosting-spend?var-period=2026-10',
    });
  });
});

describe('getSpendTrend', () => {
  it('merges Google Cloud and hosting for completed months only', async () => {
    callGrafanaMcpTool.mockResolvedValue(
      frame(
        ['invoice_month', 'before_credits', 'credits'],
        [
          ['202609', '202610'],
          [100, 200],
          [-10, -20],
        ]
      )
    );
    vmReturns(
      vector([
        { metric: { provider: 'netactuate', period: '2026-10' }, value: '40' },
        { metric: { provider: 'serverscom', period: '2026-10' }, value: '60' },
        { metric: { provider: 'serverscom', period: '2026-11' }, value: '70' },
        { metric: { provider: 'serverscom', period: '2026-01' }, value: '80' },
      ])
    );
    const result = await run('getSpendTrend', { months: 3 });
    expect(callMcpTool).toHaveBeenCalledWith('victoria-metrics-mcp-server__query', {
      query: 'sum by (provider, period) (last_over_time(hosting_invoice_line_amount_usd[2d]))',
    });
    expect(result.months).toEqual([
      {
        month: '2026-08',
        final: true,
        gcpBeforeCredits: null,
        gcpCredits: null,
        hosting: null,
        hostingTotal: null,
      },
      {
        month: '2026-09',
        final: true,
        gcpBeforeCredits: 100,
        gcpCredits: -10,
        hosting: null,
        hostingTotal: null,
      },
      {
        month: '2026-10',
        final: true,
        gcpBeforeCredits: 200,
        gcpCredits: -20,
        hosting: { NetActuate: 40, 'Servers.com': 60 },
        hostingTotal: 100,
      },
    ]);
    expect(result.dashboardUrl).toBe('https://grafana.example.test/d/spend-overview');
  });

  it('keeps hosting when Google Cloud is not available', async () => {
    callGrafanaMcpTool.mockResolvedValue(
      text({ status: 400, data: { results: { A: { error: 'Not found: Table x', status: 500 } } } })
    );
    vmReturns(vector([{ metric: { provider: 'netactuate', period: '2026-10' }, value: '40' }]));
    const result = await run('getSpendTrend', {});
    expect(result.gcpError).toBe(`${GCP_PRODUCTION_ONLY} (Not found: Table x)`);
    expect(result.months).toHaveLength(6);
    expect(result.months.at(-1)).toMatchObject({
      month: '2026-10',
      gcpBeforeCredits: null,
      hostingTotal: 40,
    });
  });

  describe('hosting basis', () => {
    const trend = async (freshness: unknown) => {
      callGrafanaMcpTool.mockResolvedValue(
        frame(['invoice_month', 'before_credits', 'credits'], [[], [], []])
      );
      vmReturns(vector([]), freshness);
      return run('getSpendTrend', { months: 3 });
    };

    it('reads a null hosting entry as no invoice lines only when the data is fresh', async () => {
      const result = await trend(lastSuccess(FRESH_RUN));
      expect(result.basis.hosting).toBe(
        'Invoiced amount for the month of service. A null hosting entry means no invoice lines are recorded for that month.'
      );
      expect(result.stale).toBeUndefined();
      expect(result.freshnessUnknown).toBeUndefined();
    });

    it('says a null hosting entry may be missing data when the data is stale', async () => {
      const result = await trend(lastSuccess(STALE_RUN));
      expect(result).toMatchObject({ stale: true, lastSuccessfulRun: STALE_RUN });
      expect(result.basis.hosting).toBe(
        `Invoiced amount for the month of service. Hosting data may be out of date or incomplete: the hosting cost exporter last succeeded at ${STALE_RUN}. Check the dashboard. A null hosting entry may mean missing data, not that no invoice lines exist.`
      );
    });

    it('says a null hosting entry may be missing data when freshness is unknown', async () => {
      const result = await trend({ error: 'unreachable' });
      expect(result.freshnessUnknown).toBe(true);
      expect(result.basis.hosting).toContain('Could not check whether hosting data is up to date.');
      expect(result.basis.hosting).toContain('may mean missing data');
      expect(result.basis.hosting).not.toContain('means no invoice lines');
    });
  });

  it('marks the previous month as not final early in the next month', () => {
    const merged = mergeTrend(['2026-10'], [], [], new Date('2026-11-03T12:00:00Z'));
    expect(merged[0].final).toBe(false);
  });
});

describe('registration', () => {
  it('has no spend tools while any setting is missing', () => {
    expect(resolveSpendConfig()).toBeNull();
    expect(Object.keys(createSpendTools())).toEqual([]);
    Object.assign(env, fullEnv, { spendGrafanaUrl: undefined });
    expect(Object.keys(createSpendTools())).toEqual([]);
    Object.assign(env, fullEnv, { mcpApiKey: undefined });
    expect(Object.keys(createSpendTools())).toEqual([]);
  });

  it('has no spend tools and warns when the table name is not valid', () => {
    Object.assign(env, fullEnv, { spendBqTable: 'billing.export_table; DROP' });
    expect(Object.keys(createSpendTools())).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });

  it('has all four tools when configured', () => {
    Object.assign(env, fullEnv);
    expect(resolveSpendConfig()).toEqual({
      table: TABLE,
      datasourceUid: 'bq-uid',
      grafanaUrl: 'https://grafana.example.test',
    });
    const tools = createSpendTools();
    expect(Object.keys(tools).sort()).toEqual([
      'getGcpSpend',
      'getGcpSpendBreakdown',
      'getHostingSpend',
      'getSpendTrend',
    ]);
  });
});
