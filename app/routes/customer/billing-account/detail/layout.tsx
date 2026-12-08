import { getBillingAccountDisplayName, getOrganizationDisplayName } from '@/features/billing/utils';
import type { EntityNav } from '@/features/milo';
import { authenticator } from '@/modules/auth';
import { billingAccountDetailRequest, orgDetailQuery } from '@/resources/request/server';
import { ENTITY_ICONS } from '@/utils/config/icons.config';
import { billingAccountRoutes } from '@/utils/config/routes.config';
import { revalidateOnParamChange } from '@/utils/helpers';
import { Activity, FileText, Handshake, LayoutDashboard } from 'lucide-react';
import { Outlet, useLoaderData, type LoaderFunctionArgs } from 'react-router';

export const handle = {
  // The account's left rail, as other detail pages have: its overview, and
  // the sections long enough for a page of their own. `handle` is module
  // scope, so the labels are plain strings, as in `NAV_SECTIONS`. The icons
  // are this rail's own, as designed, so each section reads apart: the shared
  // overview and activity icons are too close to Invoices here.
  entityNav: (
    data: Awaited<ReturnType<typeof loader>>,
    params: { orgName?: string; accountName?: string }
  ): EntityNav => {
    const orgName = params.orgName ?? data?.orgName ?? '';
    const accountName = params.accountName ?? data?.account?.metadata?.name ?? '';
    return {
      backTo: { label: 'Billing Accounts', href: billingAccountRoutes.list() },
      title: (data?.account && getBillingAccountDisplayName(data.account)) || accountName,
      icon: ENTITY_ICONS.billingAccount,
      groups: [
        {
          items: [
            {
              label: 'Overview',
              href: billingAccountRoutes.detail(orgName, accountName),
              icon: LayoutDashboard,
            },
            {
              label: 'Invoices',
              href: billingAccountRoutes.invoices(orgName, accountName),
              icon: FileText,
            },
            {
              label: 'Offer',
              href: billingAccountRoutes.contract.root(orgName, accountName),
              icon: Handshake,
            },
            {
              label: 'Activity',
              href: billingAccountRoutes.activity(orgName, accountName),
              icon: Activity,
            },
          ],
        },
      ],
    };
  },
  breadcrumb: (data: Awaited<ReturnType<typeof loader>>) => {
    const displayName = data?.account ? getBillingAccountDisplayName(data.account) : '';
    return <span>{displayName || data?.account?.metadata?.name}</span>;
  },
};

/**
 * Only what the breadcrumb and page header need. The dashboard's cards load
 * invoices, payment methods, usage and the rest on the client, so the route
 * change doesn't wait on them.
 */
export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  const session = await authenticator.getSession(request);
  const token = session?.accessToken ?? '';
  const orgName = params.orgName ?? '';
  const accountName = params.accountName ?? '';
  const empty = { account: null, orgName, orgDisplayName: orgName };

  if (!orgName || !accountName) return empty;

  try {
    const [account, organization] = await Promise.all([
      billingAccountDetailRequest(token, orgName, accountName),
      orgDetailQuery(token, orgName).catch(() => undefined),
    ]);
    return {
      account,
      orgName,
      orgDisplayName: organization ? getOrganizationDisplayName(organization) : orgName,
    };
  } catch (error) {
    // The pages say "not found or no permission" for an empty account; any
    // other failure goes to the error page instead of reading as missing.
    if (isMissingOrForbidden(error)) return empty;
    throw error;
  }
};

/** The server API client throws a `Response` carrying the upstream status. */
function isMissingOrForbidden(error: unknown): boolean {
  return error instanceof Response && (error.status === 404 || error.status === 403);
}

// Tab switches and search-param changes keep the same entity: don't reload it.
export const shouldRevalidate = revalidateOnParamChange(['orgName', 'accountName']);

export default function Layout() {
  useLoaderData<typeof loader>();
  return <Outlet />;
}
