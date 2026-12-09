import { mcpEndpointUrl } from './mcp-client';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/config/env.server', () => ({ env: {} }));

describe('mcpEndpointUrl', () => {
  it.each([
    ['https://mcp.example.test', 'https://mcp.example.test/logs'],
    ['https://mcp.example.test/', 'https://mcp.example.test/logs'],
    ['https://mcp.example.test/x/', 'https://mcp.example.test/x/logs'],
    ['https://mcp.example.test/x', 'https://mcp.example.test/x/logs'],
  ])('puts the Grafana server under %s', (mcpUrl, expected) => {
    expect(mcpEndpointUrl(mcpUrl, 'logs').href).toBe(expected);
  });

  it('keeps the cluster server at MCP_URL itself', () => {
    expect(mcpEndpointUrl('https://mcp.example.test/x').href).toBe('https://mcp.example.test/x');
  });
});
