import { datumGet, datumPost } from './api-helpers';
import {
  billingActivityFilter,
  confirmedEntitlement,
  confirmedPaymentMethods,
  CONTRACT_RENEWAL_NOTICE_DAYS,
  summarizeAccountAttention,
  summarizeAccountStanding,
  summarizeApplication,
  summarizeArrangement,
  summarizeBalance,
  summarizeBillingActivity,
  summarizeCharges,
  summarizeContract,
  summarizeContractDraft,
  summarizeCreditGrants,
  summarizeEntitlement,
  summarizeFleetAttention,
  summarizeFleetContracts,
  summarizeInvoice,
  summarizeInvoiceTotals,
  summarizeOffer,
  summarizeOrganizationOverview,
  summarizeUsage,
  type BillingAccountBalance,
} from './billing-summaries';
import {
  findOrganizations,
  listOrganizationMembers,
  toOrganizationResult,
  type OrganizationResult,
} from './customer-tools';
import { projectDisplayName } from './display-name';
import {
  isInvoiceWriterReady,
  type Charge,
  type ChargeDraft,
} from '@/features/billing/lib/charges';
import {
  CONTRACT_BILLING_ACCOUNT_LABEL,
  CONTRACT_ORGANIZATION_LABEL,
  isContractDraft,
  isContractResource,
  withDraftSnapshot,
} from '@/features/billing/lib/contract';
import { sortInvoicesPastDueFirst } from '@/features/billing/lib/invoice-summary';
import { getArrangementsForAccount } from '@/features/billing/lib/payment-terms';
import {
  BILLING_SERVICE_CONFIGURATION_NAME,
  buildOrganizationNamespace,
  DEFAULT_SERVICE_PRICING_NAMESPACE,
  getActiveBindingsForAccount,
  getActiveProjectBinding,
  getBillingAccountDisplayName,
  getOfferDisplayName,
  getPaymentMethodsForAccount,
  isDefaultPaymentMethod,
  isStaleInvoice,
  orgNameFromNamespace,
  type BillingEntitlement,
  type Invoice,
} from '@/features/billing/utils';
import { loadOrgUsageDashboard } from '@/modules/billing/usage.server';
import { billingAccountRoutes, offerRoutes, orgRoutes } from '@/utils/config/routes.config';
import type { ComMiloapisGoActivityPkgApisActivityV1Alpha1Activity } from '@openapi/activity.miloapis.com/v1alpha1';
import type {
  ComMiloapisBillingV1Alpha1BillingAccount,
  ComMiloapisBillingV1Alpha1BillingAccountBinding,
  ComMiloapisBillingV1Alpha1BillingArrangement,
  ComMiloapisBillingV1Alpha1BillingArrangementApplication,
  ComMiloapisBillingV1Alpha1CreditGrant,
  ComMiloapisBillingV1Alpha1Offer,
  ComMiloapisBillingV1Alpha1PaymentMethod,
  ComMiloapisBillingV1Alpha1ServicePricing,
} from '@openapi/billing.miloapis.com/v1alpha1';
import { tool } from 'ai';
import { z } from 'zod';

interface BillingToolDeps {
  accessToken: string;
}

function normalizeOrgName(orgName: string): string {
  return orgName.startsWith('organizations/') ? orgName.slice('organizations/'.length) : orgName;
}

function normalizeProjectName(projectName: string): string {
  return projectName.startsWith('projects/') ? projectName.slice('projects/'.length) : projectName;
}

/** An organization's control plane, where its billing resources live. */
function orgControlPlanePath(orgName: string): string {
  return `/apis/resourcemanager.miloapis.com/v1alpha1/organizations/${orgName}/control-plane`;
}

function orgBillingPath(orgName: string, subPath: string): string {
  const namespace = buildOrganizationNamespace(orgName);
  return `${orgControlPlanePath(orgName)}/apis/billing.miloapis.com/v1alpha1/namespaces/${namespace}/${subPath}`;
}

/**
 * The account's balance, served live by the usage provider in the account's
 * namespace, under the account's name.
 */
function orgBalancePath(orgName: string, billingAccountName: string): string {
  const namespace = buildOrganizationNamespace(orgName);
  return `${orgControlPlanePath(orgName)}/apis/usage.billing.miloapis.com/v1alpha1/namespaces/${namespace}/billingaccountbalances/${encodeURIComponent(billingAccountName)}`;
}

const BILLING_ROOT = '/apis/billing.miloapis.com/v1alpha1';

/** Most invoices returned in one list; the rest are counted. */
const MAX_INVOICES = 50;

/** The default offer new accounts get, from billing's service configuration. */
async function defaultOfferName(accessToken: string): Promise<string> {
  const result = await datumGet(
    `/apis/services.miloapis.com/v1alpha1/serviceconfigurations/${BILLING_SERVICE_CONFIGURATION_NAME}`,
    accessToken
  );
  return result?.error ? '' : (result?.spec?.defaultOffer?.trim() ?? '');
}

/** Most pages read when listing every invoice on the platform. */
const MAX_LIST_PAGES = 10;

/**
 * Every item of a platform-wide list, page by page, up to MAX_LIST_PAGES.
 * `truncated` says the walk stopped before the end.
 */
async function datumListAll(
  path: string,
  accessToken: string
): Promise<{ items: unknown[]; truncated: boolean } | { error: string; status?: number }> {
  const items: unknown[] = [];
  let cont = '';
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const result = await datumGet(
      cont ? `${path}${sep}continue=${encodeURIComponent(cont)}` : path,
      accessToken
    );
    if (result.error) return result;
    items.push(...(result.items ?? []));
    cont = result.metadata?.continue ?? '';
    if (!cont) return { items, truncated: false };
  }
  return { items, truncated: true };
}

/** Invoices worth showing: not the leftovers nothing updates any more. */
function liveInvoices(items: unknown[] | undefined): Invoice[] {
  return filterNotDeleting((items ?? []) as Invoice[]).filter(
    (invoice) => !isStaleInvoice(invoice)
  );
}

/** The items of a list that may have failed: none when it did. */
function itemsOrNone<T extends { metadata?: { deletionTimestamp?: string } }>(result: {
  error?: string;
  items?: unknown[];
}): T[] {
  return filterNotDeleting((result.error ? [] : (result.items ?? [])) as T[]);
}

/** Whether one page was the whole list: the API gave no token for a next page. */
function isWholeList(result: { metadata?: { continue?: string } }): boolean {
  return !result.metadata?.continue;
}

/** Most activity entries one call returns, and how far back the feed looks. */
const MAX_ACTIVITY_LIMIT = 50;
const ACTIVITY_RANGE = 'now-30d';

/** How far back the organization overview's billing activity looks. */
const OVERVIEW_ACTIVITY_RANGE = 'now-7d';
/** Most billing activity entries the overview lists. */
const OVERVIEW_ACTIVITY_LIMIT = 25;
/** Most members the overview lists. */
const MAX_OVERVIEW_MEMBERS = 25;
/** Most billing accounts findBillingAccounts returns. */
const MAX_FOUND_ACCOUNTS = 25;

/** Which of an account's fields matched a findBillingAccounts query. */
type AccountMatchField =
  'name' | 'displayName' | 'businessName' | 'contactEmail' | 'contactName' | 'organization';

const accountMatchFields = (
  account: ComMiloapisBillingV1Alpha1BillingAccount,
  query: string
): { field: AccountMatchField; value: string }[] => {
  const contact = account.spec?.contactInfo;
  const fields: { field: AccountMatchField; value: string | undefined }[] = [
    { field: 'name', value: account.metadata?.name },
    { field: 'displayName', value: getBillingAccountDisplayName(account) },
    { field: 'businessName', value: contact?.businessName },
    { field: 'contactEmail', value: contact?.email },
    { field: 'contactName', value: contact?.name },
  ];
  return fields
    .filter((f): f is { field: AccountMatchField; value: string } =>
      Boolean(f.value?.toLowerCase().includes(query))
    )
    .map((f) => ({ field: f.field, value: f.value.toLowerCase() }));
};

/** 0 for an exact match, 1 for a prefix, 2 for anywhere in a field, 3 for its org only. */
const matchRank = (matches: { value: string }[], query: string): number =>
  matches.length === 0
    ? 3
    : Math.min(...matches.map((m) => (m.value === query ? 0 : m.value.startsWith(query) ? 1 : 2)));

/** A list result's items, or its error. */
const listOrError = <T>(result: any): { items: T[] } | { error: string } =>
  result?.error
    ? { error: result.error }
    : { items: filterNotDeleting((result?.items ?? []) as any[]) as T[] };

function isActiveBinding(binding: ComMiloapisBillingV1Alpha1BillingAccountBinding): boolean {
  return !binding.status?.phase || binding.status.phase === 'Active';
}

function isBillingAccountReady(account: ComMiloapisBillingV1Alpha1BillingAccount): boolean {
  return account.status?.phase === 'Ready';
}

function filterNotDeleting<T extends { metadata?: { deletionTimestamp?: string } }>(
  items: T[]
): T[] {
  return items.filter((item) => !item.metadata?.deletionTimestamp);
}

function sanitizeBillingAccountSummary(
  account: ComMiloapisBillingV1Alpha1BillingAccount,
  linkedProjectCount: number,
  orgName: string
) {
  const name = account.metadata?.name ?? '';
  return {
    name,
    orgName,
    displayName: getBillingAccountDisplayName(account),
    phase: account.status?.phase ?? 'Provisioning',
    ready: isBillingAccountReady(account),
    currencyCode: account.spec?.currencyCode ?? 'USD',
    defaultPaymentMethodName: account.spec?.defaultPaymentMethodRef?.name ?? null,
    linkedProjectCount,
    url: billingAccountRoutes.detail(orgName, name),
  };
}

function sanitizePaymentMethod(
  method: ComMiloapisBillingV1Alpha1PaymentMethod,
  account: ComMiloapisBillingV1Alpha1BillingAccount | undefined,
  orgName: string
) {
  const card = method.status?.details?.card;
  const billingAccountName = method.spec?.billingAccountRef?.name ?? '';
  return {
    name: method.metadata?.name ?? '',
    displayName: method.spec?.displayName ?? method.metadata?.name ?? '',
    billingAccountName,
    phase: method.status?.phase ?? 'Pending',
    isDefault: isDefaultPaymentMethod(method, account),
    card: card
      ? {
          brand: card.brand ?? '',
          last4: card.last4 ?? '',
          expiryMonth: card.expiryMonth,
          expiryYear: card.expiryYear,
        }
      : null,
    url: billingAccountName
      ? billingAccountRoutes.detail(orgName, billingAccountName)
      : billingAccountRoutes.list(),
  };
}

function sanitizePaymentMethodSummary(
  method: ComMiloapisBillingV1Alpha1PaymentMethod | undefined,
  account: ComMiloapisBillingV1Alpha1BillingAccount | undefined,
  orgName: string
) {
  if (!method) return null;
  const sanitized = sanitizePaymentMethod(method, account, orgName);
  return {
    name: sanitized.name,
    displayName: sanitized.displayName,
    phase: sanitized.phase,
    card: sanitized.card,
    isDefault: sanitized.isDefault,
  };
}

function projectCountByAccount(
  bindings: ComMiloapisBillingV1Alpha1BillingAccountBinding[]
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const binding of bindings.filter(isActiveBinding)) {
    const accountName = binding.spec?.billingAccountRef?.name;
    if (!accountName) continue;
    counts.set(accountName, (counts.get(accountName) ?? 0) + 1);
  }
  return counts;
}

export function createBillingTools({ accessToken }: BillingToolDeps) {
  return {
    listBillingAccounts: tool({
      description:
        'List billing accounts across the platform or within one organization.' +
        ' Use when the operator asks about billing accounts, funding, or which accounts exist.',
      inputSchema: z.object({
        orgName: z
          .string()
          .optional()
          .describe('Optional organization resource name to scope the list'),
      }),
      execute: async ({ orgName }: { orgName?: string }) => {
        if (orgName) {
          const name = normalizeOrgName(orgName);
          const [accountsResult, bindingsResult] = await Promise.all([
            datumGet(orgBillingPath(name, 'billingaccounts'), accessToken),
            datumGet(orgBillingPath(name, 'billingaccountbindings'), accessToken),
          ]);
          if (accountsResult.error) return accountsResult;

          const accounts = filterNotDeleting(
            (accountsResult.items ?? []) as ComMiloapisBillingV1Alpha1BillingAccount[]
          );
          const bindings = filterNotDeleting(
            (bindingsResult.error
              ? []
              : (bindingsResult.items ?? [])) as ComMiloapisBillingV1Alpha1BillingAccountBinding[]
          );
          const counts = projectCountByAccount(bindings);

          return {
            accounts: accounts.map((account) =>
              sanitizeBillingAccountSummary(
                account,
                counts.get(account.metadata?.name ?? '') ?? 0,
                name
              )
            ),
            url: billingAccountRoutes.list(),
          };
        }

        const result = await datumGet(
          '/apis/billing.miloapis.com/v1alpha1/billingaccounts?limit=100',
          accessToken
        );
        if (result.error) return result;

        const accounts = filterNotDeleting(
          (result.items ?? []) as ComMiloapisBillingV1Alpha1BillingAccount[]
        );

        return {
          accounts: accounts.map((account) => {
            const accountOrgName = orgNameFromNamespace(account.metadata?.namespace);
            // The bindings aren't read here; billing counts them on the account.
            return sanitizeBillingAccountSummary(
              account,
              account.status?.linkedProjectsCount ?? 0,
              accountOrgName
            );
          }),
          // One page is read: with more accounts than that, the rest aren't listed.
          truncatedList: !isWholeList(result),
          url: billingAccountRoutes.list(),
        };
      },
    }),

    getBillingAccount: tool({
      description:
        'Get details for a specific billing account: contact, linked projects, default payment method,' +
        ' whether it can pay and is up to date with its invoices, its payment terms, its offer or contract' +
        ' (dates, term and whether a renewal decision is due), and what needs attention on it.',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
        billingAccountName: z.string().describe('The billing account resource name'),
      }),
      execute: async ({
        orgName,
        billingAccountName,
      }: {
        orgName: string;
        billingAccountName: string;
      }) => {
        const name = normalizeOrgName(orgName);
        const [
          accountResult,
          bindingsResult,
          paymentMethodsResult,
          entitlementsResult,
          invoicesResult,
        ] = await Promise.all([
          datumGet(orgBillingPath(name, `billingaccounts/${billingAccountName}`), accessToken),
          datumGet(orgBillingPath(name, 'billingaccountbindings'), accessToken),
          datumGet(orgBillingPath(name, 'paymentmethods'), accessToken),
          datumGet(orgBillingPath(name, 'billingentitlements'), accessToken),
          datumGet(orgBillingPath(name, 'invoices?limit=500'), accessToken),
        ]);
        if (accountResult.error) return accountResult;

        const entitlement = itemsOrNone<BillingEntitlement>(entitlementsResult).find(
          (be) => be.spec?.billingAccountRef?.name === billingAccountName
        );
        const offerName = entitlement?.spec?.offerRef?.name;
        const offerResult = offerName
          ? await datumGet(`${BILLING_ROOT}/offers/${offerName}`, accessToken)
          : null;
        const offer =
          offerResult && !offerResult.error
            ? (offerResult as ComMiloapisBillingV1Alpha1Offer)
            : null;

        const account = accountResult as ComMiloapisBillingV1Alpha1BillingAccount;
        const bindings =
          itemsOrNone<ComMiloapisBillingV1Alpha1BillingAccountBinding>(bindingsResult);
        const paymentMethods =
          itemsOrNone<ComMiloapisBillingV1Alpha1PaymentMethod>(paymentMethodsResult);

        const linkedBindings = getActiveBindingsForAccount(bindings, billingAccountName);
        const linkedProjects = linkedBindings
          .map((binding) => binding.spec?.projectRef?.name)
          .filter((projectName): projectName is string => Boolean(projectName))
          .map((projectName) => ({
            name: projectName,
            url: `/customers/projects/${encodeURIComponent(projectName)}`,
          }));

        const accountPaymentMethods = getPaymentMethodsForAccount(
          paymentMethods,
          billingAccountName
        );
        const defaultPmName = account.spec?.defaultPaymentMethodRef?.name;
        const defaultPaymentMethod = sanitizePaymentMethodSummary(
          accountPaymentMethods.find((pm) => pm.metadata?.name === defaultPmName),
          account,
          name
        );

        const contact = account.spec?.contactInfo;
        const address = contact?.address;
        const now = new Date();

        return {
          ...sanitizeBillingAccountSummary(account, linkedProjects.length, name),
          contact: {
            name: contact?.name,
            businessName: contact?.businessName,
            email: contact?.email,
            invoiceEmailCount: contact?.invoiceEmails?.length ?? 0,
          },
          address: address
            ? {
                city: address.city,
                country: address.country,
                region: address.region,
                postalCode: address.postalCode,
              }
            : null,
          taxIds:
            account.spec?.taxIds?.map((tax) => ({
              type: tax.type,
            })) ?? [],
          linkedProjects,
          defaultPaymentMethod,
          paymentMethodCount: accountPaymentMethods.length,
          standing: summarizeAccountStanding(account),
          offer: summarizeEntitlement(entitlement, offer, account, now),
          // The dashboard banner's checks. A list that couldn't be read
          // leaves its checks in notChecked rather than passing them.
          attention: summarizeAccountAttention({
            account,
            invoices: invoicesResult.error
              ? undefined
              : liveInvoices(invoicesResult.items).filter(
                  (invoice) => invoice.spec?.billingAccountRef?.name === billingAccountName
                ),
            // A page that didn't reach the end of its list can't show the
            // account has no card or no offer.
            paymentMethods: paymentMethodsResult.error
              ? undefined
              : confirmedPaymentMethods(
                  account,
                  accountPaymentMethods,
                  isWholeList(paymentMethodsResult)
                ),
            entitlement: entitlementsResult.error
              ? undefined
              : confirmedEntitlement(entitlement, isWholeList(entitlementsResult)),
            invoicesComplete: isWholeList(invoicesResult),
            now,
          }),
        };
      },
    }),

    getProjectBillingBinding: tool({
      description:
        'Get the billing account that funds a project.' +
        ' Use when the operator asks which account pays for a project.',
      inputSchema: z.object({
        projectName: z.string().describe('The project resource name'),
      }),
      execute: async ({ projectName }: { projectName: string }) => {
        const name = normalizeProjectName(projectName);
        const project = await datumGet(
          `/apis/resourcemanager.miloapis.com/v1alpha1/projects/${name}`,
          accessToken
        );
        if (project.error) return project;

        const orgName = project.spec?.organizationRef?.name;
        if (!orgName) {
          return { error: 'Project has no organization reference.' };
        }

        const bindingsResult = await datumGet(
          orgBillingPath(orgName, 'billingaccountbindings'),
          accessToken
        );
        if (bindingsResult.error) return bindingsResult;

        const bindings = filterNotDeleting(
          (bindingsResult.items ?? []) as ComMiloapisBillingV1Alpha1BillingAccountBinding[]
        );
        const binding = getActiveProjectBinding(bindings, name);

        if (!binding?.spec?.billingAccountRef?.name) {
          return {
            status: 'no-binding' as const,
            message: 'This project does not have a billing account binding.',
            projectName: name,
            projectUrl: `/customers/projects/${encodeURIComponent(name)}`,
          };
        }

        const billingAccountName = binding.spec.billingAccountRef.name;
        const accountResult = await datumGet(
          orgBillingPath(orgName, `billingaccounts/${billingAccountName}`),
          accessToken
        );
        if (accountResult.error) return accountResult;

        const account = accountResult as ComMiloapisBillingV1Alpha1BillingAccount;

        return {
          status: 'ok' as const,
          projectName: name,
          projectDisplayName: projectDisplayName(project.metadata) || name,
          orgName,
          billingAccountName,
          billingAccountDisplayName: getBillingAccountDisplayName(account),
          billingAccountPhase: account.status?.phase ?? 'Provisioning',
          billingAccountReady: isBillingAccountReady(account),
          billingAccountUrl: billingAccountRoutes.detail(orgName, billingAccountName),
          projectUrl: `/customers/projects/${encodeURIComponent(name)}`,
        };
      },
    }),

    listPaymentMethods: tool({
      description:
        'List payment methods for an organization, optionally filtered to one billing account.' +
        ' Use when the operator asks about cards or payment methods on file.',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
        billingAccountName: z
          .string()
          .optional()
          .describe('Optional billing account name to filter payment methods'),
      }),
      execute: async ({
        orgName,
        billingAccountName,
      }: {
        orgName: string;
        billingAccountName?: string;
      }) => {
        const name = normalizeOrgName(orgName);
        const [paymentMethodsResult, accountsResult] = await Promise.all([
          datumGet(orgBillingPath(name, 'paymentmethods'), accessToken),
          datumGet(orgBillingPath(name, 'billingaccounts'), accessToken),
        ]);
        if (paymentMethodsResult.error) return paymentMethodsResult;

        const paymentMethods = filterNotDeleting(
          (paymentMethodsResult.items ?? []) as ComMiloapisBillingV1Alpha1PaymentMethod[]
        );
        const accounts = filterNotDeleting(
          (accountsResult.error
            ? []
            : (accountsResult.items ?? [])) as ComMiloapisBillingV1Alpha1BillingAccount[]
        );

        const accountByName = new Map(
          accounts.map((account) => [account.metadata?.name ?? '', account])
        );

        const filtered = billingAccountName
          ? paymentMethods.filter((pm) => pm.spec?.billingAccountRef?.name === billingAccountName)
          : paymentMethods;

        return {
          paymentMethods: filtered.map((pm) =>
            sanitizePaymentMethod(
              pm,
              accountByName.get(pm.spec?.billingAccountRef?.name ?? ''),
              name
            )
          ),
          url: billingAccountName
            ? billingAccountRoutes.detail(name, billingAccountName)
            : billingAccountRoutes.list(),
        };
      },
    }),
    listInvoices: tool({
      description:
        "List an organization's invoices, optionally for one billing account, with each one's number" +
        " (the one printed on it), what's owed, credits applied and how overdue it is. Past-due" +
        ' invoices come first. Use for invoice history, balances owed, or "is this account paid up?".',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
        billingAccountName: z
          .string()
          .optional()
          .describe('Optional billing account name to filter invoices'),
      }),
      execute: async ({
        orgName,
        billingAccountName,
      }: {
        orgName: string;
        billingAccountName?: string;
      }) => {
        const name = normalizeOrgName(orgName);
        const result = await datumGet(orgBillingPath(name, 'invoices?limit=500'), accessToken);
        if (result.error) return result;

        const now = new Date();
        const invoices = liveInvoices(result.items).filter(
          (invoice) =>
            !billingAccountName || invoice.spec?.billingAccountRef?.name === billingAccountName
        );
        const sorted = sortInvoicesPastDueFirst(invoices);
        return {
          totals: summarizeInvoiceTotals(invoices, now),
          invoices: sorted.slice(0, MAX_INVOICES).map((invoice) => summarizeInvoice(invoice, now)),
          moreInvoices: Math.max(0, sorted.length - MAX_INVOICES),
          url: billingAccountName
            ? billingAccountRoutes.detail(name, billingAccountName)
            : billingAccountRoutes.list(),
        };
      },
    }),

    listPastDueInvoices: tool({
      description:
        'List past-due invoices across the whole platform, most overdue first.' +
        ' Use when the operator asks who owes money, which accounts are overdue, or for a collections view.',
      inputSchema: z.object({}),
      execute: async () => {
        const result = await datumListAll(`${BILLING_ROOT}/invoices?limit=500`, accessToken);
        if ('error' in result) return result;

        const now = new Date();
        const pastDue = liveInvoices(result.items)
          .filter((invoice) => invoice.status?.phase === 'PastDue')
          .map((invoice) => {
            const orgName = orgNameFromNamespace(invoice.metadata?.namespace);
            const summary = summarizeInvoice(invoice, now);
            return {
              ...summary,
              orgName,
              url: summary.billingAccountName
                ? billingAccountRoutes.detail(orgName, summary.billingAccountName)
                : billingAccountRoutes.list(),
            };
          })
          .sort((a, b) => b.daysOverdue - a.daysOverdue);
        return {
          pastDueCount: pastDue.length,
          invoices: pastDue.slice(0, MAX_INVOICES),
          moreInvoices: Math.max(0, pastDue.length - MAX_INVOICES),
          // Stopped paging before the end of the platform's invoices.
          truncatedList: result.truncated,
        };
      },
    }),

    getPaymentTerms: tool({
      description:
        "Get a billing account's payment terms (invoice terms granted by staff): the terms in effect" +
        " or scheduled, earlier ones, and the customer's applications for terms." +
        ' Use when the operator asks about net days, credit limits, PO numbers, or a terms application.',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
        billingAccountName: z.string().describe('The billing account resource name'),
      }),
      execute: async ({
        orgName,
        billingAccountName,
      }: {
        orgName: string;
        billingAccountName: string;
      }) => {
        const name = normalizeOrgName(orgName);
        const [arrangementsResult, applicationsResult] = await Promise.all([
          datumGet(orgBillingPath(name, 'billingarrangements'), accessToken),
          datumGet(orgBillingPath(name, 'billingarrangementapplications'), accessToken),
        ]);
        if (arrangementsResult.error) return arrangementsResult;

        const now = new Date();
        const arrangements = getArrangementsForAccount(
          filterNotDeleting(
            (arrangementsResult.items ?? []) as ComMiloapisBillingV1Alpha1BillingArrangement[]
          ),
          billingAccountName
        ).map((arrangement) => summarizeArrangement(arrangement, now));
        const applications = filterNotDeleting(
          (applicationsResult.error
            ? []
            : (applicationsResult.items ??
              [])) as ComMiloapisBillingV1Alpha1BillingArrangementApplication[]
        )
          .filter((app) => app.spec?.billingAccountRef?.name === billingAccountName)
          .map((app) => summarizeApplication(app, name));

        return {
          current:
            arrangements.find((a) => a.phase === 'Active') ??
            arrangements.find((a) => a.phase === 'Scheduled') ??
            null,
          history: arrangements,
          applications,
          url: billingAccountRoutes.detail(name, billingAccountName),
        };
      },
    }),

    listPaymentTermsApplications: tool({
      description:
        'List customer applications for payment terms (pay by invoice) across the platform.' +
        ' Defaults to the ones waiting for review. Use when the operator asks what needs reviewing.',
      inputSchema: z.object({
        phase: z
          .enum(['Pending', 'Approved', 'Declined', 'Withdrawn', 'All'])
          .optional()
          .describe('Which applications to list; Pending (awaiting review) when omitted'),
      }),
      execute: async ({ phase = 'Pending' }: { phase?: string }) => {
        const result = await datumGet(
          `${BILLING_ROOT}/billingarrangementapplications?limit=500`,
          accessToken
        );
        if (result.error) return result;

        const applications = filterNotDeleting(
          (result.items ?? []) as ComMiloapisBillingV1Alpha1BillingArrangementApplication[]
        )
          .map((app) => summarizeApplication(app, orgNameFromNamespace(app.metadata?.namespace)))
          .filter((app) => phase === 'All' || app.phase === phase)
          .sort((a, b) => (a.submittedAt ?? '').localeCompare(b.submittedAt ?? ''));
        return {
          phase,
          count: applications.length,
          applications,
          // One page is read: with more applications than that, the count is a lower bound.
          truncatedList: !isWholeList(result),
        };
      },
    }),

    getBillingAccountUsage: tool({
      description:
        "Get a billing account's usage and spend for its current or previous billing cycle, by meter." +
        " Spend is after the offer's discounts, as the invoice charges it; each spend also gives the" +
        ' amount before discounts and the discount when billing reports them.' +
        ' Use when the operator asks what an account is spending, what drives its bill, or how usage compares.',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
        billingAccountName: z.string().describe('The billing account resource name'),
        cycle: z
          .enum(['current', 'previous'])
          .optional()
          .describe('Which billing cycle; current when omitted'),
      }),
      execute: async ({
        orgName,
        billingAccountName,
        cycle,
      }: {
        orgName: string;
        billingAccountName: string;
        cycle?: 'current' | 'previous';
      }) => {
        const name = normalizeOrgName(orgName);
        try {
          const dashboard = await loadOrgUsageDashboard(name, accessToken, {
            billingAccountParam: billingAccountName,
            cycleParam: cycle,
          });
          return {
            ...summarizeUsage(dashboard),
            url: billingAccountRoutes.detail(name, billingAccountName),
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Failed to load usage' };
        }
      },
    }),

    listOffers: tool({
      description:
        'List the offers (pricing plans) billing accounts can be put on, and which is the default.' +
        " Offers made for one account's contract are left out unless asked for.",
      inputSchema: z.object({
        includeContracts: z
          .boolean()
          .optional()
          .describe("Also list offers made for individual accounts' contracts"),
      }),
      execute: async ({ includeContracts = false }: { includeContracts?: boolean }) => {
        const [offersResult, defaultName] = await Promise.all([
          datumGet(`${BILLING_ROOT}/offers?limit=500`, accessToken),
          defaultOfferName(accessToken),
        ]);
        if (offersResult.error) return offersResult;

        const offers = filterNotDeleting(
          (offersResult.items ?? []) as ComMiloapisBillingV1Alpha1Offer[]
        ).filter((offer) => includeContracts || !isContractResource(offer));
        return {
          defaultOffer: defaultName || null,
          offers: offers.map((offer) => summarizeOffer(offer, defaultName)),
        };
      },
    }),

    getOffer: tool({
      description:
        'Get an offer and every price it charges: usage rates, one-time and monthly fees, and discounts.' +
        ' Use when the operator asks what an offer or plan costs.',
      inputSchema: z.object({
        offerName: z.string().describe('The offer resource name'),
      }),
      execute: async ({ offerName }: { offerName: string }) => {
        const [offerResult, defaultName] = await Promise.all([
          datumGet(`${BILLING_ROOT}/offers/${offerName}`, accessToken),
          defaultOfferName(accessToken),
        ]);
        if (offerResult.error) return offerResult;
        return summarizeOffer(offerResult as ComMiloapisBillingV1Alpha1Offer, defaultName, {
          withPrices: true,
        });
      },
    }),

    getBillingAccountContract: tool({
      description:
        "Get a billing account's negotiated contract in full: when it starts and bills, its term" +
        ' (length, what happens at the end, where it is now, renewal and stop dates, the offer after),' +
        ' every fee (amount, quantity, interval, billed in advance or arrears, periods, end and supply' +
        ' dates), whether usage is billed, the invoices still to come, a fee change waiting for the' +
        ' next billing date, and any draft contract or draft fee change not yet published.',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
        billingAccountName: z.string().describe('The billing account resource name'),
      }),
      execute: async ({
        orgName,
        billingAccountName,
      }: {
        orgName: string;
        billingAccountName: string;
      }) => {
        const name = normalizeOrgName(orgName);
        // A contract's Offers, drafts included, carry the account's labels.
        const selector = `${CONTRACT_BILLING_ACCOUNT_LABEL}=${billingAccountName},${CONTRACT_ORGANIZATION_LABEL}=${name}`;
        const [accountResult, entitlementsResult, contractOffersResult] = await Promise.all([
          datumGet(orgBillingPath(name, `billingaccounts/${billingAccountName}`), accessToken),
          datumGet(orgBillingPath(name, 'billingentitlements'), accessToken),
          datumGet(
            `${BILLING_ROOT}/offers?labelSelector=${encodeURIComponent(selector)}&limit=500`,
            accessToken
          ),
        ]);
        if (accountResult.error) return accountResult;
        if (entitlementsResult.error) return entitlementsResult;

        const account = accountResult as ComMiloapisBillingV1Alpha1BillingAccount;
        const entitlement = itemsOrNone<BillingEntitlement>(entitlementsResult).find(
          (be) => be.spec?.billingAccountRef?.name === billingAccountName
        );
        // The newest draft: saving updates the one an account has.
        const rawDraft = itemsOrNone<ComMiloapisBillingV1Alpha1Offer>(contractOffersResult)
          .filter(isContractDraft)
          .sort((a, b) =>
            (b.metadata?.creationTimestamp ?? '').localeCompare(a.metadata?.creationTimestamp ?? '')
          )[0];

        const offerName = entitlement?.spec?.offerRef?.name;
        // A draft has no snapshot of its own: its fees are read from its pricings.
        const [offerResult, pricingsResult] = await Promise.all([
          offerName ? datumGet(`${BILLING_ROOT}/offers/${offerName}`, accessToken) : null,
          rawDraft
            ? datumListAll(
                `${BILLING_ROOT}/namespaces/${DEFAULT_SERVICE_PRICING_NAMESPACE}/servicepricings?limit=500`,
                accessToken
              )
            : null,
        ]);
        const offer =
          offerResult && !offerResult.error
            ? (offerResult as ComMiloapisBillingV1Alpha1Offer)
            : null;
        const pricings =
          pricingsResult && !('error' in pricingsResult)
            ? (pricingsResult.items as ComMiloapisBillingV1Alpha1ServicePricing[])
            : null;

        const now = new Date();
        return {
          orgName: name,
          billingAccountName,
          displayName: getBillingAccountDisplayName(account),
          offer: offerName
            ? {
                name: offerName,
                displayName: offer ? getOfferDisplayName(offer) : offerName,
                url: offerRoutes.detail(offerName),
              }
            : null,
          // Null when the account has no contract.
          contract: summarizeContract({ account, entitlement, offer, now }),
          // Without its offer the contract has no fees or invoices to show,
          // which mustn't read as a contract that bills nothing.
          ...(offerName && !offer
            ? {
                offerError: `Couldn't read the offer ${offerName}, so the fees and upcoming invoices aren't known: ${offerResult?.error ?? 'no answer'}`,
              }
            : {}),
          // No entitlement on a page that wasn't the whole list isn't "no contract".
          ...(!entitlement && !isWholeList(entitlementsResult)
            ? {
                contractError:
                  "The organization has more entitlements than were read, so whether this account has a contract isn't known.",
              }
            : {}),
          draft: rawDraft
            ? summarizeContractDraft({
                draft: pricings ? withDraftSnapshot(rawDraft, pricings) : rawDraft,
                hasPrices: Boolean(pricings),
                account,
                entitlement,
                now,
              })
            : null,
          ...(contractOffersResult.error
            ? { draftError: `Couldn't check for a draft: ${contractOffersResult.error}` }
            : {}),
          url: billingAccountRoutes.detail(name, billingAccountName),
          // Where staff set the contract up or change its fees; a draft is
          // published from the account's page.
          editUrl: billingAccountRoutes.contract.edit(name, billingAccountName),
        };
      },
    }),

    listBillingAccountCharges: tool({
      description:
        'List the one-off charges staff added to a billing account, newest first, and its charge drafts:' +
        " what each is for, the amount, when it's invoiced, whether it can still be removed, and the" +
        ' invoice it went on. Use when the operator asks what was charged, or what is about to be.' +
        ' Notes are staff-only: never repeat them to a customer.',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
        billingAccountName: z.string().describe('The billing account resource name'),
      }),
      execute: async ({
        orgName,
        billingAccountName,
      }: {
        orgName: string;
        billingAccountName: string;
      }) => {
        const name = normalizeOrgName(orgName);
        const [accountResult, chargesResult, draftsResult, invoicesResult] = await Promise.all([
          datumGet(orgBillingPath(name, `billingaccounts/${billingAccountName}`), accessToken),
          datumListAll(orgBillingPath(name, 'charges?limit=500'), accessToken),
          datumGet(orgBillingPath(name, 'chargedrafts'), accessToken),
          datumGet(orgBillingPath(name, 'invoices?limit=500'), accessToken),
        ]);
        if (accountResult.error) return accountResult;
        // The account's page: charges have no page of their own in the portal.
        const url = billingAccountRoutes.detail(name, billingAccountName);
        if ('error' in chargesResult) {
          // A control plane without the Charge resource has no charges to show.
          return chargesResult.status === 404
            ? { served: false, message: "This environment doesn't have staff charges yet.", url }
            : chargesResult;
        }

        const forAccount = <T extends { spec?: { billingAccountRef?: { name?: string } } }>(
          items: T[]
        ) => items.filter((item) => item.spec?.billingAccountRef?.name === billingAccountName);
        return {
          served: true,
          // Billing only accepts charges on accounts whose invoices its invoice writer writes.
          acceptsCharges: isInvoiceWriterReady(
            accountResult as ComMiloapisBillingV1Alpha1BillingAccount
          ),
          ...summarizeCharges({
            charges: forAccount(filterNotDeleting(chargesResult.items as Charge[])),
            // Unreadable or unserved drafts read as none, as on the charges card.
            drafts: forAccount(itemsOrNone<ChargeDraft>(draftsResult)),
            invoices: itemsOrNone<Invoice>(invoicesResult),
          }),
          // Stopped paging before the end of the organization's charges.
          truncatedList: chargesResult.truncated,
          url,
        };
      },
    }),

    getBillingAccountCredits: tool({
      description:
        "Get a billing account's credits: its balance (credit remaining, what's owed on issued" +
        ' invoices, and a forecast of the current period: estimated spend, credit used and amount due)' +
        ' and every credit grant with its amount, reason, phase, expiry and what is left of it.' +
        ' Use when the operator asks about credits, a welcome or goodwill credit, or what an account' +
        ' will owe this period.',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
        billingAccountName: z.string().describe('The billing account resource name'),
      }),
      execute: async ({
        orgName,
        billingAccountName,
      }: {
        orgName: string;
        billingAccountName: string;
      }) => {
        const name = normalizeOrgName(orgName);
        const [grantsResult, balanceResult] = await Promise.all([
          datumGet(orgBillingPath(name, 'creditgrants?limit=500'), accessToken),
          datumGet(orgBalancePath(name, billingAccountName), accessToken),
        ]);
        if (grantsResult.error && balanceResult.error) return grantsResult;

        const balance = balanceResult.error ? null : (balanceResult as BillingAccountBalance);
        const grants = itemsOrNone<ComMiloapisBillingV1Alpha1CreditGrant>(grantsResult).filter(
          (grant) => grant.spec?.billingAccountRef?.name === billingAccountName
        );
        return {
          balance: balance ? summarizeBalance(balance) : null,
          // Not every usage provider serves the balance; without it, what's
          // used and left of each grant isn't known.
          ...(balanceResult.error
            ? {
                balanceError:
                  balanceResult.status === 404
                    ? "The balance isn't served in this environment, so what's left of each grant isn't known."
                    : `Couldn't read the balance: ${balanceResult.error}`,
              }
            : {}),
          ...(grantsResult.error
            ? { grantsError: `Couldn't read the credit grants: ${grantsResult.error}` }
            : summarizeCreditGrants(grants, balance)),
          url: billingAccountRoutes.detail(name, billingAccountName),
        };
      },
    }),

    getBillingActivity: tool({
      description:
        "Get an organization's billing activity for the last 30 days, newest first, as the billing" +
        " account's Activity page shows it: what people changed (accounts, payment methods, payment" +
        ' terms, contracts, charges) and what happened to the bills (invoices issued, emailed, paid,' +
        ' declined, past due, voided). Use for "what happened to this account\'s bills?".' +
        " It covers every billing account in the organization: the feed can't be narrowed to one.",
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
        billingAccountName: z
          .string()
          .optional()
          .describe(
            "Optional billing account name. It doesn't narrow the feed; it links to that account's Activity page."
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_ACTIVITY_LIMIT)
          .default(25)
          .describe('Max entries to return (default 25)'),
        cursor: z
          .string()
          .optional()
          .describe('Pagination cursor from a previous response. Pass this when hasMore is true.'),
      }),
      execute: async ({
        orgName,
        billingAccountName,
        limit,
        cursor,
      }: {
        orgName: string;
        billingAccountName?: string;
        limit: number;
        cursor?: string;
      }) => {
        const name = normalizeOrgName(orgName);
        const result = await datumPost(
          `${orgControlPlanePath(name)}/apis/activity.miloapis.com/v1alpha1/activityqueries`,
          {
            apiVersion: 'activity.miloapis.com/v1alpha1',
            kind: 'ActivityQuery',
            spec: {
              startTime: ACTIVITY_RANGE,
              endTime: 'now',
              limit,
              filter: billingActivityFilter(name),
              ...(cursor ? { continue: cursor } : {}),
            },
          },
          accessToken
        );
        if (result.error) return result;

        const activities = (result.status?.results ??
          []) as ComMiloapisGoActivityPkgApisActivityV1Alpha1Activity[];
        const nextCursor: string | undefined = result.status?.continue || undefined;
        return {
          window: '30d',
          // Every billing account in the organization, not one.
          scope: 'organization' as const,
          activities: activities.map(summarizeBillingActivity),
          hasMore: Boolean(nextCursor),
          ...(nextCursor ? { cursor: nextCursor } : {}),
          url: billingAccountName
            ? billingAccountRoutes.activity(name, billingAccountName)
            : orgRoutes.activity.root(name),
        };
      },
    }),

    findBillingAccounts: tool({
      description:
        'Find billing accounts across the whole platform by account name, display name, business' +
        ' name, contact email or contact name, or by the name of the organization that owns them' +
        ' (partial and case-insensitive). Each result names its organization, so the per-account' +
        ' billing tools can be called next. Use when the operator names a company, a customer or an' +
        " account and the organization isn't known.",
      inputSchema: z.object({
        query: z
          .string()
          .min(2)
          .describe('Account or business name, contact email or name, or organization name'),
      }),
      execute: async ({ query }: { query: string }) => {
        const q = query.trim().toLowerCase();
        const [accountsResult, orgsResult] = await Promise.all([
          datumListAll(`${BILLING_ROOT}/billingaccounts?limit=500`, accessToken),
          findOrganizations(query, accessToken),
        ]);
        if ('error' in accountsResult) return accountsResult;

        const orgs = new Map<string, OrganizationResult>(
          'error' in orgsResult ? [] : orgsResult.results.map((org) => [org.name, org])
        );
        const matched = filterNotDeleting(
          accountsResult.items as ComMiloapisBillingV1Alpha1BillingAccount[]
        )
          .map((account) => {
            const orgName = orgNameFromNamespace(account.metadata?.namespace);
            const matches = accountMatchFields(account, q);
            const org = orgs.get(orgName);
            return { account, orgName, org, matches, rank: matchRank(matches, q) };
          })
          .filter(({ matches, org }) => matches.length > 0 || org)
          .sort((a, b) => a.rank - b.rank);

        return {
          results: matched
            .slice(0, MAX_FOUND_ACCOUNTS)
            .map(({ account, orgName, org, matches }) => ({
              ...sanitizeBillingAccountSummary(
                account,
                account.status?.linkedProjectsCount ?? 0,
                orgName
              ),
              businessName: account.spec?.contactInfo?.businessName ?? null,
              contactEmail: account.spec?.contactInfo?.email ?? null,
              orgDisplayName: org?.displayName ?? null,
              orgUrl: orgRoutes.detail(orgName),
              matchedOn: [
                ...matches.map((m) => m.field),
                ...(org ? (['organization'] as const) : []),
              ],
            })),
          moreResults: Math.max(0, matched.length - MAX_FOUND_ACCOUNTS),
          // The organization search failed, so accounts matching only by their org are missing.
          ...('error' in orgsResult ? { organizationSearchError: orgsResult.error } : {}),
          // Stopped paging before the end of the platform's billing accounts.
          truncatedList: accountsResult.truncated,
          query,
        };
      },
    }),

    getOrganizationOverview: tool({
      description:
        'Get everything about one organization in a single call: who it is (display name, company,' +
        ' type, onboarding), its members, its projects and which billing account funds each, every' +
        ' billing account that is not archived with its standing, offer or contract and what needs' +
        ' attention, the last 7 days of billing activity, and `needsAction`: what staff should act' +
        ' on, most urgent first. Use for "tell me about <org>", "what\'s going on with <org>" and' +
        ' "what needs doing for <org>". Find the organization with searchOrganizations first.',
      inputSchema: z.object({
        orgName: z.string().describe('The organization resource name'),
      }),
      execute: async ({ orgName }: { orgName: string }) => {
        const name = normalizeOrgName(orgName);
        const [
          orgResult,
          membersResult,
          projectsResult,
          accountsResult,
          bindingsResult,
          paymentMethodsResult,
          entitlementsResult,
          invoicesResult,
          activityResult,
        ] = await Promise.all([
          datumGet(
            `/apis/resourcemanager.miloapis.com/v1alpha1/organizations/${name}`,
            accessToken
          ),
          listOrganizationMembers(name, accessToken),
          // Every page: a project or binding left on a later page would read as
          // a project with no billing account.
          datumListAll(
            `${orgControlPlanePath(name)}/apis/resourcemanager.miloapis.com/v1alpha1/projects?limit=500`,
            accessToken
          ),
          datumListAll(orgBillingPath(name, 'billingaccounts?limit=500'), accessToken),
          datumListAll(orgBillingPath(name, 'billingaccountbindings?limit=500'), accessToken),
          datumGet(orgBillingPath(name, 'paymentmethods'), accessToken),
          datumGet(orgBillingPath(name, 'billingentitlements'), accessToken),
          datumGet(orgBillingPath(name, 'invoices?limit=500'), accessToken),
          datumPost(
            `${orgControlPlanePath(name)}/apis/activity.miloapis.com/v1alpha1/activityqueries`,
            {
              apiVersion: 'activity.miloapis.com/v1alpha1',
              kind: 'ActivityQuery',
              spec: {
                startTime: OVERVIEW_ACTIVITY_RANGE,
                endTime: 'now',
                limit: OVERVIEW_ACTIVITY_LIMIT,
                filter: billingActivityFilter(name),
              },
            },
            accessToken
          ),
        ]);
        // Without the organization there's nothing to give an overview of.
        if (orgResult.error) return orgResult;

        const projects = listOrError<any>(projectsResult);
        const accounts = listOrError<ComMiloapisBillingV1Alpha1BillingAccount>(accountsResult);
        const entitlements = listOrError<BillingEntitlement>(entitlementsResult);

        const projectList =
          'items' in projects
            ? projects.items.map((p) => ({
                name: (p.metadata?.name ?? '') as string,
                displayName: projectDisplayName(p.metadata),
              }))
            : undefined;

        const offerNames = [
          ...new Set(
            ('items' in entitlements ? entitlements.items : [])
              .map((e) => e.spec?.offerRef?.name)
              .filter((offer): offer is string => Boolean(offer))
          ),
        ];
        const offerResults = await Promise.all(
          offerNames.map((offer) => datumGet(`${BILLING_ROOT}/offers/${offer}`, accessToken))
        );
        const offers = new Map<string, ComMiloapisBillingV1Alpha1Offer>(
          offerNames.flatMap((offer, i) =>
            offerResults[i]?.error ? [] : [[offer, offerResults[i]]]
          )
        );

        const overview =
          'items' in accounts
            ? summarizeOrganizationOverview({
                orgName: name,
                accounts: accounts.items,
                bindings: 'error' in bindingsResult ? undefined : itemsOrNone(bindingsResult),
                accountsComplete: !('error' in accountsResult) && !accountsResult.truncated,
                bindingsComplete: !('error' in bindingsResult) && !bindingsResult.truncated,
                paymentMethods: paymentMethodsResult.error
                  ? undefined
                  : itemsOrNone<ComMiloapisBillingV1Alpha1PaymentMethod>(paymentMethodsResult),
                entitlements: 'items' in entitlements ? entitlements.items : undefined,
                offers,
                invoices: invoicesResult.error ? undefined : liveInvoices(invoicesResult.items),
                projects: projectList,
                paymentMethodsComplete:
                  !paymentMethodsResult.error && isWholeList(paymentMethodsResult),
                entitlementsComplete: !entitlementsResult.error && isWholeList(entitlementsResult),
                invoicesComplete: !invoicesResult.error && isWholeList(invoicesResult),
                now: new Date(),
              })
            : null;

        const activityCursor: string | undefined = activityResult.status?.continue || undefined;
        return {
          organization: {
            ...toOrganizationResult(orgResult),
            contactEmail: orgResult.spec?.contactInfo?.email ?? null,
            createdAt: orgResult.metadata?.creationTimestamp ?? null,
          },
          members:
            'error' in membersResult
              ? { error: membersResult.error }
              : {
                  items: membersResult.members.slice(0, MAX_OVERVIEW_MEMBERS),
                  moreMembers: Math.max(0, membersResult.members.length - MAX_OVERVIEW_MEMBERS),
                },
          projects: projectList
            ? {
                items:
                  overview?.projects ??
                  projectList.map((p) => ({
                    ...p,
                    url: `/customers/projects/${encodeURIComponent(p.name)}`,
                  })),
              }
            : { error: 'error' in projects ? projects.error : 'unknown' },
          billing: overview
            ? {
                accounts: overview.billingAccounts,
                archivedAccountCount: overview.archivedAccountCount,
                unboundProjectCount: overview.unboundProjectCount,
                notChecked: overview.notChecked,
              }
            : { error: 'error' in accounts ? accounts.error : 'unknown' },
          needsAction: overview?.needsAction ?? null,
          // Lists that stopped paging before their end: what's missing from them isn't known.
          truncatedLists: Object.entries({
            projects: projectsResult,
            billingAccounts: accountsResult,
            projectBindings: bindingsResult,
          })
            .filter(([, list]) => !('error' in list) && list.truncated)
            .map(([listName]) => listName),
          billingActivity: activityResult.error
            ? { error: activityResult.error }
            : {
                window: '7d',
                activities: (
                  (activityResult.status?.results ??
                    []) as ComMiloapisGoActivityPkgApisActivityV1Alpha1Activity[]
                ).map(summarizeBillingActivity),
                hasMore: Boolean(activityCursor),
                url: orgRoutes.activity.root(name),
              },
          url: orgRoutes.detail(name),
        };
      },
    }),

    listContracts: tool({
      description:
        'List negotiated contracts across the whole platform. By default only those needing a' +
        " decision, soonest first: billing's renewal flag is on (term ending soon, running month to" +
        ' month, or a stop that is blocked), or a term ends, a contract stops or a recurring fee ends' +
        ' within the window. Use when the operator asks which contracts are up for renewal or ending soon.',
      inputSchema: z.object({
        withinDays: z
          .number()
          .int()
          .min(1)
          .max(730)
          .default(CONTRACT_RENEWAL_NOTICE_DAYS)
          .describe(
            `How far ahead to look for terms, stops and fees ending (default ${CONTRACT_RENEWAL_NOTICE_DAYS}, billing's renewal notice)`
          ),
        all: z
          .boolean()
          .default(false)
          .describe('List every contract, not only those needing a decision'),
      }),
      execute: async ({ withinDays, all }: { withinDays: number; all: boolean }) => {
        const result = await datumListAll(`${BILLING_ROOT}/billingaccounts?limit=500`, accessToken);
        if ('error' in result) return result;
        return {
          ...summarizeFleetContracts(
            filterNotDeleting(result.items as ComMiloapisBillingV1Alpha1BillingAccount[]),
            new Date(),
            { withinDays, all }
          ),
          // Stopped paging before the end of the platform's billing accounts.
          truncatedList: result.truncated,
        };
      },
    }),

    listBillingAccountsNeedingAttention: tool({
      description:
        'List the billing accounts across the whole platform that need attention, worst first: the' +
        " billing account dashboard's checks (past-due invoices, a failed, missing or expiring card," +
        ' an unusual invoice, a large unpaid card balance, no offer, no tax ID) run for every account,' +
        ' plus a contract renewal that is due and payment terms about to end. Archived accounts are' +
        ' skipped, and the card checks only count for accounts that fund a project. When a list stops' +
        " before its end, a card or offer that wasn't read is left in the account's notChecked, never" +
        ' reported as missing.' +
        ' Use when the operator asks which accounts need attention or what is wrong across billing.',
      inputSchema: z.object({
        minSeverity: z
          .enum(['error', 'warning', 'info'])
          .default('warning')
          .describe(
            'The least severe issue that puts an account on the list; warning when omitted. byIssue counts every severity.'
          ),
      }),
      execute: async ({ minSeverity }: { minSeverity: 'error' | 'warning' | 'info' }) => {
        const [accounts, invoices, paymentMethods, entitlements] = await Promise.all([
          datumListAll(`${BILLING_ROOT}/billingaccounts?limit=500`, accessToken),
          datumListAll(`${BILLING_ROOT}/invoices?limit=500`, accessToken),
          datumListAll(`${BILLING_ROOT}/paymentmethods?limit=500`, accessToken),
          datumListAll(`${BILLING_ROOT}/billingentitlements?limit=500`, accessToken),
        ]);
        // Without these three there's nothing to check; entitlements only feed the offer check.
        if ('error' in accounts) return accounts;
        if ('error' in invoices) return invoices;
        if ('error' in paymentMethods) return paymentMethods;

        const truncated = Object.entries({ accounts, invoices, paymentMethods, entitlements })
          .filter(([, list]) => !('error' in list) && list.truncated)
          .map(([listName]) => listName);
        return {
          ...summarizeFleetAttention({
            accounts: filterNotDeleting(
              accounts.items as ComMiloapisBillingV1Alpha1BillingAccount[]
            ),
            invoices: filterNotDeleting(invoices.items as Invoice[]),
            paymentMethods: filterNotDeleting(
              paymentMethods.items as ComMiloapisBillingV1Alpha1PaymentMethod[]
            ),
            entitlements:
              'error' in entitlements
                ? undefined
                : filterNotDeleting(entitlements.items as BillingEntitlement[]),
            invoicesComplete: !invoices.truncated,
            // A list cut short can't show an account has no card or no offer.
            paymentMethodsComplete: !paymentMethods.truncated,
            entitlementsComplete: 'error' in entitlements || !entitlements.truncated,
            now: new Date(),
            minSeverity,
          }),
          // Lists that stopped paging before their end: the result is a lower bound.
          truncatedLists: truncated,
        };
      },
    }),
  };
}
