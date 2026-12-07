import type { Route } from './+types/root';
import AuthError from '@/components/error/auth';
import GenericError from '@/components/error/generic';
import { ClientHintCheck } from '@/components/misc/client-hints';
import { FaviconLinks } from '@/components/misc/favicon-links';
import type { PublicEnv } from '@/hooks';
import { GraphQLProvider } from '@/modules/graphql/provider';
import { loadCatalog, useLocale } from '@/modules/i18n/lingui';
import { linguiServer } from '@/modules/i18n/lingui.server';
import { queryClient } from '@/modules/tanstack/query';
import { useNonce } from '@/providers/nonce.provider';
import styles from '@/styles/root.css?url';
import { env } from '@/utils/config/env.server';
import { getSidebarState, localeCookie } from '@/utils/cookies';
import { API_GROUP_LABELS } from '@/utils/errors/api-group-labels';
import { ErrorDescriptionProvider } from '@datum-cloud/datum-ui/error-content';
import { RHFAdapter } from '@datum-cloud/datum-ui/form/adapters/rhf';
import { configureProgress, startProgress, stopProgress } from '@datum-cloud/datum-ui/nprogress';
import { ThemeProvider, ThemeScript, useTheme } from '@datum-cloud/datum-ui/theme';
import { Toaster } from '@datum-cloud/datum-ui/toast';
import { i18n } from '@lingui/core';
import * as Sentry from '@sentry/react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import type { SSRData } from '@urql/core';
import clsx from 'clsx';
import { NuqsAdapter } from 'nuqs/adapters/react-router/v8';
import { useEffect, useMemo } from 'react';
import {
  data,
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLoaderData,
  useMatches,
  useNavigation,
  useRouteError,
  type ShouldRevalidateFunctionArgs,
} from 'react-router';

export const links: Route.LinksFunction = () => [{ rel: 'stylesheet', href: styles, as: 'style' }];

export async function loader({ request }: Route.LoaderArgs) {
  const locale = await linguiServer.getLocale(request);
  const cookie = await localeCookie.serialize(locale);

  return data(
    {
      locale,
      // Milo sub-nav rail's collapsed/expanded preference (see the sub-nav
      // parity plan) — read here so the rail renders in the right state on
      // first paint instead of flashing its default then correcting itself.
      sidebarOpen: getSidebarState(request),
      ENV: {
        DEBUG: env.isDebug,
        SENTRY_ENV: env.SENTRY_ENV,
        SENTRY_DSN: env.SENTRY_DSN,
        SENTRY_UI_URL: env.sentryUiUrl,
        VERSION: env.VERSION,
        AUTH_OIDC_ISSUER: env.AUTH_OIDC_ISSUER,
        CLOUD_PORTAL_URL: env.CLOUD_PORTAL_URL,
        CHATBOT_ENABLED: env.chatbotEnabled,
        AI_GATEWAY_MODEL: env.aiGatewayModel,
        ANTHROPIC_MODEL: env.anthropicModel,
        MCP_ENABLED: !!(env.mcpUrl && env.mcpApiKey),
        MAXMIND_ACCOUNT_ID: env.MAXMIND_ACCOUNT_ID,
      } satisfies PublicEnv,
    },
    { headers: { 'Set-Cookie': cookie } }
  );
}

export function shouldRevalidate({
  formMethod,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  // locale/ENV/sidebarOpen are resolved once per document load — none of them
  // change as a result of an ordinary client-side navigation, only a fresh
  // request (or an explicit useRevalidator().revalidate(), e.g.
  // ClientHintCheck's scheme-change listener, which bypasses this entirely).
  // A form submission is the one navigation type that could plausibly change
  // one of them, so defer to the default in that case.
  if (formMethod) return defaultShouldRevalidate;
  return false;
}

function App() {
  const data = useLoaderData<typeof loader>();
  const { resolvedTheme } = useTheme();
  const nonce = useNonce();
  const locale = useLocale();

  const lang = useMemo(() => locale ?? 'en', [locale]);

  useEffect(() => {
    if (i18n.locale !== locale) {
      loadCatalog(locale);
    }
  }, [locale]);

  return (
    // overscroll-none goes on <html>: it's the element that scrolls, and the
    // browser ignores it on <body>. Without it the page rubber-bands, the
    // sticky bars move with it and the fixed left rail doesn't.
    <html lang={lang} className={clsx(resolvedTheme, 'overscroll-none')} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <FaviconLinks />
        <ClientHintCheck nonce={nonce} />
        <ThemeScript nonce={nonce} attribute="class" defaultTheme="light" />
        <Meta />
        <Links nonce={nonce} />
      </head>
      <body className="bg-background overscroll-none font-sans antialiased">
        <Outlet />

        <Toaster
          richColors
          theme={resolvedTheme as 'light' | 'dark'}
          className="toaster group"
          style={
            {
              '--normal-bg': 'var(--popover)',
              '--normal-text': 'var(--popover-foreground)',
              '--normal-border': 'var(--border)',
            } as React.CSSProperties
          }
        />

        <ScrollRestoration nonce={nonce} />
        <Scripts nonce={nonce} />
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `window.ENV = ${JSON.stringify(data?.ENV)}`,
          }}
        />
      </body>
    </html>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  // ThemeProvider always renders its own inline theme script (a duplicate of
  // the <ThemeScript> in <head>); without the nonce the CSP blocks it.
  const nonce = useNonce();

  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem nonce={nonce}>
      {children}
    </ThemeProvider>
  );
}

export default function AppWithProviders() {
  const navigation = useNavigation();
  const matches = useMatches();

  const urqlState = useMemo<SSRData>(() => {
    return matches.reduce<SSRData>((acc, match) => {
      const state = (match.loaderData as Record<string, unknown> | null)?.urqlState;
      if (state && typeof state === 'object') {
        return { ...acc, ...(state as SSRData) };
      }
      return acc;
    }, {});
  }, [matches]);

  useEffect(() => {
    configureProgress();
  }, []);

  useEffect(() => {
    if (navigation.state === 'loading') {
      startProgress();
    } else {
      stopProgress();
    }
  }, [navigation.state]);

  return (
    <QueryClientProvider client={queryClient}>
      <GraphQLProvider scope={{ type: 'global' }} urqlState={urqlState}>
        <RHFAdapter>
          <NuqsAdapter>
            <ErrorDescriptionProvider apiGroupLabels={API_GROUP_LABELS}>
              <App />
            </ErrorDescriptionProvider>
          </NuqsAdapter>
        </RHFAdapter>
      </GraphQLProvider>
    </QueryClientProvider>
  );
}

function ErrorLayout({ children }: { children: React.ReactNode }) {
  const nonce = useNonce();
  const { resolvedTheme } = useTheme();

  return (
    <html lang="en" className={clsx(resolvedTheme, 'overscroll-none')} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <ThemeScript nonce={nonce} attribute="class" defaultTheme="light" />
        <Meta />
        <Links nonce={nonce} />
      </head>
      <body className="bg-background overscroll-none font-sans antialiased">
        <div className="flex min-h-screen items-center justify-center">{children}</div>

        <ScrollRestoration nonce={nonce} />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  let message = "We've encountered a problem, please try again. Sorry!";
  let requestId: string | undefined;
  let status: number | undefined;
  let detail: unknown = error;

  if (isRouteErrorResponse(error)) {
    if (error.statusText === 'AUTH_ERROR') {
      return (
        <ErrorLayout>
          <AuthError message={error.data.message} requestId={error.data?.requestId} />
        </ErrorLayout>
      );
    } else if (error?.data?.message) {
      message = error.data.message;
      requestId = error.data.requestId;
    } else {
      message = `${error.status} ${error.statusText}`;
    }
    status = error.status;
    detail = { ...(typeof error.data === 'object' ? error.data : {}), message };
  } else if (error instanceof Error) {
    // you only want to capture non 404-errors that reach the boundary
    Sentry.captureException(error);
    message = error.message;
  }

  return (
    <ErrorLayout>
      <GenericError message={message} requestId={requestId} error={detail} status={status} />
    </ErrorLayout>
  );
}
