import { env } from '@/utils/config/env.server';
import { logger } from '@/utils/logger';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const CLIENT_TTL_MS = 5 * 60 * 1000;
const GRAFANA_MCP_PATH = 'logs';

const cache = new Map<string, { client: Client; connectedAt: number }>();

export function mcpEndpointUrl(mcpUrl: string, path?: string): URL {
  if (!path) return new URL(mcpUrl);
  const base = mcpUrl.endsWith('/') ? mcpUrl : `${mcpUrl}/`;
  return new URL(path, base);
}

function mcpEndpoint(path?: string): URL | null {
  if (!env.mcpUrl || !env.mcpApiKey) {
    logger.warn('MCP not configured', {
      hasUrl: !!env.mcpUrl,
      hasApiKey: !!env.mcpApiKey,
    });
    return null;
  }
  return mcpEndpointUrl(env.mcpUrl, path);
}

async function getCachedClient(url: URL): Promise<Client | null> {
  const key = url.href;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.connectedAt < CLIENT_TTL_MS) {
    return cached.client;
  }

  try {
    const transport = new StreamableHTTPClientTransport(url, {
      requestInit: {
        headers: { 'x-api-key': env.mcpApiKey ?? '' },
      },
    });

    const client = new Client({ name: 'staff-portal-mcp', version: '1.0.0' });
    await client.connect(transport);

    cache.set(key, { client, connectedAt: Date.now() });
    return client;
  } catch (err) {
    logger.error('MCP connection failed', {
      url: key,
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
    return null;
  }
}

export async function getMcpClient(): Promise<Client | null> {
  const url = mcpEndpoint();
  return url ? getCachedClient(url) : null;
}

export async function getGrafanaMcpClient(): Promise<Client | null> {
  const url = mcpEndpoint(GRAFANA_MCP_PATH);
  return url ? getCachedClient(url) : null;
}

const MAX_RESULT_CHARS = 30_000;

function truncateContent(content: unknown): unknown {
  if (!Array.isArray(content)) return content;
  return content.map((item: any) => {
    if (
      item.type === 'text' &&
      typeof item.text === 'string' &&
      item.text.length > MAX_RESULT_CHARS
    ) {
      return {
        ...item,
        text: item.text.slice(0, MAX_RESULT_CHARS) + '\n\n… [truncated — response too large]',
      };
    }
    return item;
  });
}

async function callToolWith(
  client: Client | null,
  unavailable: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<any> {
  if (!client) {
    return { error: unavailable };
  }

  try {
    const result = await client.callTool({ name: toolName, arguments: args });

    return { ...result, content: truncateContent(result.content) };
  } catch (err) {
    logger.error('MCP tool call failed', {
      toolName,
      args,
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
    return {
      error: `MCP tool call failed: ${err instanceof Error ? err.message : 'unknown'}`,
    };
  }
}

export async function callMcpTool(toolName: string, args: Record<string, unknown>): Promise<any> {
  return callToolWith(
    await getMcpClient(),
    'MCP cluster is not configured or unreachable',
    toolName,
    args
  );
}

export async function callGrafanaMcpTool(
  toolName: string,
  args: Record<string, unknown>
): Promise<any> {
  return callToolWith(
    await getGrafanaMcpClient(),
    'Grafana MCP is not configured or unreachable',
    toolName,
    args
  );
}
