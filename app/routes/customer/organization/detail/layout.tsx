import type { Route } from './+types/layout';
import { CustomerStatus } from '@/components/badge';
import { DetailShell, type EntityNav } from '@/features/milo';
import { useEnv } from '@/hooks';
import { authenticator } from '@/modules/auth';
import { useOrganizationQuery } from '@/resources/request/client';
import { orgDetailQuery } from '@/resources/request/server';
import { ACTION_ICONS, ENTITY_ICONS, TAB_ICONS } from '@/utils/config/icons.config';
import { orgRoutes, cloudPortalUrls } from '@/utils/config/routes.config';
import { revalidateOnParamChange } from '@/utils/helpers';
import { LinkButton } from '@datum-cloud/datum-ui/button';
import { Trans, useLingui } from '@lingui/react/macro';
import { ComMiloapisResourcemanagerV1Alpha1Organization } from '@openapi/resourcemanager.miloapis.com/v1alpha1';
import { useMemo } from 'react';
import { useLoaderData, useLocation } from 'react-router';

export const handle = {
  breadcrumb: (data: ComMiloapisResourcemanagerV1Alpha1Organization) => {
    const displayName =
      data?.metadata?.annotations?.['kubernetes.io/display-name'] || data?.metadata?.name;
    return <span>{displayName}</span>;
  },
  // `handle` is module scope (no hooks, no `useLingui` macro — see
  // entity-scoped-left-nav.md's i18n gap, tracked as a follow-up), so these
  // labels are plain strings, same as `NAV_SECTIONS`.
  entityNav: (
    data: ComMiloapisResourcemanagerV1Alpha1Organization,
    params: { orgName?: string }
  ): EntityNav => {
    const orgName = params.orgName ?? data?.metadata?.name ?? '';
    const displayName = data?.metadata?.annotations?.['kubernetes.io/display-name'] || orgName;
    const quotasBase = `${orgRoutes.detail(orgName)}/quotas`;

    return {
      backTo: { label: 'Organizations', href: orgRoutes.list() },
      title: displayName,
      icon: ENTITY_ICONS.organization,
      groups: [
        {
          items: [
            { label: 'Overview', href: orgRoutes.detail(orgName), icon: TAB_ICONS.overview },
            { label: 'Projects', href: orgRoutes.project(orgName), icon: ENTITY_ICONS.project },
            {
              label: 'Resources',
              icon: ENTITY_ICONS.resource,
              match: [orgRoutes.edge(orgName), orgRoutes.dns(orgName), orgRoutes.domain(orgName)],
              children: [
                { label: 'ALB', href: orgRoutes.edge(orgName) },
                { label: 'DNS', href: orgRoutes.dns(orgName) },
                { label: 'Domains', href: orgRoutes.domain(orgName) },
              ],
            },
            { label: 'Members', href: orgRoutes.member(orgName), icon: ENTITY_ICONS.user },
            { label: 'Usage', href: orgRoutes.usage(orgName), icon: TAB_ICONS.usage },
            {
              label: 'Billing',
              href: orgRoutes.billing(orgName),
              icon: ENTITY_ICONS.billingAccount,
            },
            {
              label: 'Activity',
              icon: ENTITY_ICONS.activity,
              match: orgRoutes.activity.root(orgName),
              children: [
                { label: 'Feed', href: orgRoutes.activity.root(orgName) },
                { label: 'Events', href: orgRoutes.activity.events(orgName) },
                { label: 'Audit Logs', href: orgRoutes.activity.auditLogs(orgName) },
              ],
            },
            {
              label: 'Quotas',
              icon: TAB_ICONS.quotas,
              match: quotasBase,
              children: [
                { label: 'Usage', href: orgRoutes.quota.usage(orgName) },
                { label: 'Grants', href: orgRoutes.quota.grant(orgName) },
              ],
            },
            {
              label: 'Feature Flags',
              href: orgRoutes.featureFlags(orgName),
              icon: TAB_ICONS.featureFlags,
            },
          ],
        },
      ],
    };
  },
};

export const loader = async ({ params, request }: Route.LoaderArgs) => {
  const session = await authenticator.getSession(request);
  const data = await orgDetailQuery(session?.accessToken ?? '', params?.orgName ?? '');

  return data;
};

// Tab switches and search-param changes keep the same entity: don't reload it.
export const shouldRevalidate = revalidateOnParamChange(['orgName']);

export default function Layout() {
  const { t } = useLingui();
  const data = useLoaderData<typeof loader>();
  const env = useEnv();
  const { pathname } = useLocation();

  const orgName = data?.metadata?.name ?? '';
  const k8sDisplayName = data?.metadata?.annotations?.['kubernetes.io/display-name'] || orgName;

  const { data: gqlOrg } = useOrganizationQuery(orgName);
  const companyName = gqlOrg?.contactInfo?.businessName?.trim() || null;
  const gqlDisplayName = gqlOrg?.displayName?.trim() || null;
  const headerTitle = companyName || gqlDisplayName || k8sDisplayName;
  const headerSubtitle = companyName
    ? [gqlDisplayName && gqlDisplayName !== companyName ? gqlDisplayName : null, orgName]
        .filter(Boolean)
        .join(' · ')
    : orgName;

  const cloudOrgUrl = useMemo(() => {
    const base = cloudPortalUrls.org(env?.CLOUD_PORTAL_URL, orgName);
    if (!base) return null;
    if (pathname.startsWith(orgRoutes.project(orgName))) return `${base}/projects`;
    if (pathname.startsWith(orgRoutes.member(orgName))) return `${base}/team`;
    if (pathname.startsWith(orgRoutes.activity.root(orgName))) return `${base}/activity`;
    if (
      pathname.startsWith(orgRoutes.quota.usage(orgName)) ||
      pathname.startsWith(orgRoutes.quota.grant(orgName))
    )
      return `${base}/quotas`;
    return base;
  }, [env, orgName, pathname]);

  return (
    <DetailShell
      icon={
        <div className="bg-muted flex size-10 items-center justify-center rounded-md">
          <ENTITY_ICONS.organization className="size-5" />
        </div>
      }
      name={
        <span className="flex flex-wrap items-center gap-2">
          <span>{headerTitle}</span>
          {gqlOrg && (
            <CustomerStatus
              status={gqlOrg.onboardingStatus}
              tooltip={
                gqlOrg.onboardingComplete
                  ? t`Fully onboarded`
                  : (gqlOrg.onboardingMessage ??
                    gqlOrg.onboardingReason ??
                    t`Onboarding incomplete`)
              }
            />
          )}
        </span>
      }
      subtitle={headerSubtitle}
      actions={
        cloudOrgUrl && (
          <LinkButton
            href={cloudOrgUrl}
            target="_blank"
            rel="noopener noreferrer"
            type="secondary"
            theme="outline"
            size="small"
            icon={<ACTION_ICONS.externalLink size={12} />}
            iconPosition="right">
            <Trans>View in Cloud Portal</Trans>
          </LinkButton>
        )
      }
    />
  );
}
