import { getOrigin, toBoolean } from '@/utils/helpers';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  APP_URL: z.url(),
  API_URL: z.url(),
  GRAPHQL_URL: z.url(),
  AUTH_OIDC_ISSUER: z.url(),
  AUTH_OIDC_CLIENT_ID: z.string(),
  SESSION_SECRET: z.string().min(32),
  VERSION: z.string(),

  // Optional configuration
  CLOUD_PORTAL_URL: z.url().optional(),
  AUTH_OIDC_SCOPES: z.string().optional(),
  AUTH_OIDC_CLIENT_SECRET: z.string().optional(),
  OTEL_ENABLED: z.string().optional(),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
  OTEL_LOG_LEVEL: z.string().optional(),
  SENTRY_ENV: z.string().optional(),
  SENTRY_DSN: z.string().optional(),

  // Chatbot / AI assistant — prefer AI gateway; fall back to direct Anthropic
  // (prod still uses ANTHROPIC_* until the gateway is released there).
  CHATBOT_ENABLED: z.string().optional(),
  AI_GATEWAY_URL: z.url().optional(),
  AI_GATEWAY_TOKEN: z.string().optional(),
  AI_GATEWAY_TOKEN_FILE: z.string().optional(),
  AI_GATEWAY_MODEL: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().optional(),

  // Sentry API (for chatbot tools)
  SENTRY_API_URL: z.string().optional(),
  SENTRY_API_TOKEN: z.string().optional(),
  SENTRY_ORGANIZATION: z.string().optional(),
  SENTRY_EXCLUDED_PROJECTS: z.string().default('staff-portal,internal'),

  // MCP cluster tools
  MCP_URL: z.string().optional(),
  MCP_API_KEY: z.string().optional(),

  // Infrastructure spend tools — BigQuery billing export through Grafana MCP
  SPEND_BQ_TABLE: z.string().optional(),
  SPEND_BQ_DATASOURCE_UID: z.string().optional(),
  SPEND_GRAFANA_URL: z.string().optional(),

  // Internal wiki (Wiki.js GraphQL) — assistant knowledge source
  WIKI_API_URL: z.url().optional(),
  WIKI_API_TOKEN: z.string().optional(),

  // Staff access control
  STAFF_GROUP_NAME: z.string().default('staff-users'),

  // MaxMind minFraud account ID — used to deep-link from a fraud
  // evaluation's maxmind provider step into the MaxMind portal.
  MAXMIND_ACCOUNT_ID: z.string().optional(),

  // Portal plugin system (see app/modules/plugins/) — dev-only static
  // registry source. "<slug>=<url>,…" for quick UI iteration, or a JSON array
  // of spec-shaped entries for richer options. Both are hard-disabled outside
  // NODE_ENV=development.
  PORTAL_PLUGINS: z.string().optional(),
  PORTAL_PLUGINS_JSON: z.string().optional(),

  // Portal plugin system — platform registry source. Path to a kubeconfig
  // (mounted from a cert-manager CSI volume) used to watch ProviderPortalPlugin
  // on milo's control plane at boot. Meant for real deployments — no
  // NODE_ENV gating, unlike the dev-only vars above.
  PLATFORM_REGISTRY_KUBECONFIG: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

function getEnv(): Env {
  try {
    return envSchema.parse(process.env);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const missingVars = error.issues.map((issue) => issue.path.join('.')).join(', ');
      throw new Error(`Missing or invalid environment variables: ${missingVars}`);
    }
    throw error;
  }
}

/**
 * CYPRESS switches off the staff-membership check on every page and API route,
 * so it must never reach a production server. Refuse to start if it does.
 */
export function assertNoCypressInProduction(
  nodeEnv: string | undefined,
  cypress: string | undefined
): void {
  if (nodeEnv === 'production' && toBoolean(cypress)) {
    throw new Error('CYPRESS must not be set when NODE_ENV is production');
  }
}

const parsedEnv = getEnv();
assertNoCypressInProduction(parsedEnv.NODE_ENV, process.env.CYPRESS);

export const env = {
  ...parsedEnv,
  authOidcScopes: parsedEnv.AUTH_OIDC_SCOPES
    ? parsedEnv.AUTH_OIDC_SCOPES.split(/[ ,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [],
  isDev: parsedEnv.NODE_ENV === 'development',
  isProd: parsedEnv.NODE_ENV === 'production',
  isTest: parsedEnv.NODE_ENV === 'test',
  isDebug: toBoolean(process.env.DEBUG),
  isCypress: toBoolean(process.env.CYPRESS) && parsedEnv.NODE_ENV !== 'production',
  isOtelEnabled: toBoolean(parsedEnv.OTEL_ENABLED) && parsedEnv.OTEL_EXPORTER_OTLP_ENDPOINT !== '',
  isSentryEnabled: !!parsedEnv.SENTRY_DSN,
  sentryUiUrl: getOrigin(parsedEnv.SENTRY_DSN),
  chatbotEnabled: toBoolean(parsedEnv.CHATBOT_ENABLED),
  aiGatewayUrl: parsedEnv.AI_GATEWAY_URL,
  aiGatewayToken: parsedEnv.AI_GATEWAY_TOKEN,
  aiGatewayTokenFile: parsedEnv.AI_GATEWAY_TOKEN_FILE,
  aiGatewayModel: parsedEnv.AI_GATEWAY_MODEL,
  anthropicApiKey: parsedEnv.ANTHROPIC_API_KEY,
  anthropicModel: parsedEnv.ANTHROPIC_MODEL,
  sentryApiUrl: parsedEnv.SENTRY_API_URL,
  sentryApiToken: parsedEnv.SENTRY_API_TOKEN,
  sentryOrganization: parsedEnv.SENTRY_ORGANIZATION ?? 'sentry',
  sentryExcludedProjects: parsedEnv.SENTRY_EXCLUDED_PROJECTS
    ? parsedEnv.SENTRY_EXCLUDED_PROJECTS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [],
  sentryEnvironment: parsedEnv.SENTRY_ENV,
  mcpUrl: parsedEnv.MCP_URL,
  mcpApiKey: parsedEnv.MCP_API_KEY,
  spendBqTable: parsedEnv.SPEND_BQ_TABLE,
  spendBqDatasourceUid: parsedEnv.SPEND_BQ_DATASOURCE_UID,
  spendGrafanaUrl: parsedEnv.SPEND_GRAFANA_URL,
  wikiApiUrl: parsedEnv.WIKI_API_URL,
  wikiApiToken: parsedEnv.WIKI_API_TOKEN,
  staffGroupName: parsedEnv.STAFF_GROUP_NAME,
};
