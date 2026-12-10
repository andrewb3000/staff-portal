import { buildSystemPrompt } from './system-prompt';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { env } = vi.hoisted(() => ({ env: {} as Record<string, string | undefined> }));

vi.mock('@/utils/config/env.server', () => ({ env }));

const spendEnv = {
  mcpUrl: 'https://mcp.example.test',
  mcpApiKey: 'key',
  spendBqTable: 'example-project.billing.export_table',
  spendBqDatasourceUid: 'bq-uid',
  spendGrafanaUrl: 'https://grafana.example.test',
};

const prompt = () =>
  buildSystemPrompt()
    .map((message) => message.content)
    .join('\n');

beforeEach(() => {
  for (const key of Object.keys(env)) delete env[key];
});

describe('buildSystemPrompt', () => {
  it('does not mention spend tools when they are not configured', () => {
    expect(prompt()).not.toMatch(/spend tools|getGcpSpend|infrastructure spend/i);
  });

  it('adds the spend section after the static prompt when the tools are configured', () => {
    Object.assign(env, spendEnv);
    const messages = buildSystemPrompt();
    const withoutSpend = (() => {
      for (const key of Object.keys(env)) delete env[key];
      return buildSystemPrompt();
    })();

    expect(messages).toHaveLength(3);
    expect(messages[0]).toEqual(withoutSpend[0]);
    expect(messages[1].content).toContain('## Infrastructure spend tools');
    expect(messages[1].content).toContain('`getGcpSpend`');
    expect(messages[1].content).toContain('Never use `queryClusterMetrics`');
    expect(messages[1].content).toMatch(/`stale` or `freshnessUnknown`.*may be out of date/);
  });
});
