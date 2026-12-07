import {
  type ContractDraftPreview,
  billingAccountBindingListForOrgQuery,
  billingAccountBindingListQuery,
  billingAccountDetailQuery,
  billingAccountListForOrgQuery,
  billingAccountListQuery,
  billingArrangementApplicationDetailQuery,
  billingArrangementApplicationListForOrgQuery,
  listAllBillingArrangementApplications,
  billingArrangementDeclineListForOrgQuery,
  billingArrangementListForOrgQuery,
  billingEntitlementForAccountQuery,
  changeContractFees,
  chargeDraftListForAccountQuery,
  chargeListForAccountQuery,
  contractDraftQuery,
  contractOfferListQuery,
  createCharge,
  createBillingArrangement,
  createBillingArrangementDecline,
  createOffer,
  deleteCharge,
  deleteChargeDraft,
  discardContractDraft,
  invoiceListForOrgQuery,
  offerDetailQuery,
  offerListQuery,
  paymentMethodListForOrgQuery,
  paymentMethodListQuery,
  patchBillingAccountContact,
  patchBillingArrangement,
  previewNextInvoice,
  saveChargeDraft,
  publishContractDraft,
  publishOffer,
  saveContractDraft,
  servicePricingListQuery,
  setUpContract,
  switchBillingEntitlementOffer,
  updateDraftOffer,
  updateOfferDisplayName,
  type ChangeContractFeesInput,
  type CreateOfferInput,
  type SaveContractDraftInput,
  type SetUpContractInput,
} from '../apis/billing.api';
import type { ChargeDraft, ChargeDraftSpec, ChargeSpec } from '@/features/billing/lib/charges';
import type { ContactMergePatch } from '@/features/billing/lib/contact-details';
import type {
  ArrangementMergePatch,
  BillingArrangementSpec,
} from '@/features/billing/lib/payment-terms';
import {
  getApplicationPhase,
  type BillingArrangementApplication,
  type BillingArrangementDeclineSpec,
} from '@/features/billing/lib/payment-terms-applications';
import { ListQueryParams } from '@/resources/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

export const billingQueryKeys = {
  all: ['billing-accounts'] as const,
  list: (params?: ListQueryParams) => ['billing-accounts', 'list', params] as const,
  orgList: (orgName: string) => ['billing-accounts', 'org', orgName] as const,
  detail: (orgName: string, accountName: string) =>
    ['billing-accounts', 'detail', orgName, accountName] as const,
  bindings: (orgName: string) => ['billing-accounts', 'bindings', orgName] as const,
  bindingsAll: ['billing-accounts', 'bindings', 'all'] as const,
  paymentMethods: (orgName: string) => ['billing-accounts', 'payment-methods', orgName] as const,
  paymentMethodsAll: ['billing-accounts', 'payment-methods', 'all'] as const,
  invoices: (orgName: string) => ['billing-accounts', 'invoices', orgName] as const,
  charges: (orgName: string, accountName: string) =>
    ['billing-accounts', 'charges', orgName, accountName] as const,
  chargeDrafts: (orgName: string, accountName: string) =>
    ['billing-accounts', 'charge-drafts', orgName, accountName] as const,
  offers: {
    all: ['offers'] as const,
    list: (params?: ListQueryParams) => ['offers', 'list', params] as const,
    detail: (name: string) => ['offers', 'detail', name] as const,
    contractDraft: (orgName: string, accountName: string) =>
      ['offers', 'contract-draft', orgName, accountName] as const,
    contractOffers: (orgName: string, accountName: string) =>
      ['offers', 'contract-offers', orgName, accountName] as const,
  },
  servicePricings: {
    list: (namespace: string) => ['service-pricings', 'list', namespace] as const,
  },
  entitlements: {
    forAccount: (orgName: string, accountName: string) =>
      ['billing-entitlements', orgName, accountName] as const,
  },
  arrangements: {
    forOrg: (orgName: string) => ['billing-arrangements', orgName] as const,
  },
  applications: {
    all: ['billing-arrangement-applications'] as const,
    list: ['billing-arrangement-applications', 'list'] as const,
    forOrg: (orgName: string) => ['billing-arrangement-applications', 'org', orgName] as const,
    detail: (orgName: string, applicationName: string) =>
      ['billing-arrangement-applications', 'detail', orgName, applicationName] as const,
  },
  declines: {
    forOrg: (orgName: string) => ['billing-arrangement-declines', orgName] as const,
  },
};

export const useBillingAccountListQuery = (params?: ListQueryParams) =>
  useQuery({
    queryKey: billingQueryKeys.list(params),
    queryFn: () => billingAccountListQuery(params),
    staleTime: 5 * 60 * 1000,
  });

export const useBillingAccountListForOrgQuery = (orgName: string) =>
  useQuery({
    queryKey: billingQueryKeys.orgList(orgName),
    queryFn: () => billingAccountListForOrgQuery(orgName),
    enabled: !!orgName,
    staleTime: 5 * 60 * 1000,
  });

/** `initialData` seeds the cache from a route loader so the page doesn't fetch the account twice. */
/**
 * One billing account. `loaderData` is the copy a route loader just fetched:
 * it seeds an empty cache, and replaces a cached copy it's newer than, which
 * `initialData` alone wouldn't within `staleTime`.
 */
export const useBillingAccountDetailQuery = (
  orgName: string,
  accountName: string,
  loaderData?: Awaited<ReturnType<typeof billingAccountDetailQuery>>
) => {
  const queryClient = useQueryClient();
  const queryKey = billingQueryKeys.detail(orgName, accountName);
  const loaderVersion = loaderData?.metadata?.resourceVersion;

  useEffect(() => {
    if (!loaderData) return;
    const cached = queryClient.getQueryData<typeof loaderData>(queryKey);
    if (cached?.metadata?.resourceVersion !== loaderVersion) {
      queryClient.setQueryData(queryKey, loaderData);
    }
    // Keyed on the version: a new loader copy of the same version changes nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryClient, orgName, accountName, loaderVersion]);

  return useQuery({
    queryKey,
    queryFn: () => billingAccountDetailQuery(orgName, accountName),
    enabled: !!orgName && !!accountName,
    staleTime: 5 * 60 * 1000,
    initialData: loaderData,
  });
};

/** Saves staff's edit of a billing account's contact details and tax IDs. */
export const usePatchBillingAccountContactMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: ContactMergePatch) =>
      patchBillingAccountContact(orgName, accountName, patch),
    onSuccess: async (account) => {
      if (account) queryClient.setQueryData(billingQueryKeys.detail(orgName, accountName), account);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: billingQueryKeys.detail(orgName, accountName) }),
        queryClient.invalidateQueries({ queryKey: billingQueryKeys.orgList(orgName) }),
      ]);
    },
  });
};

/** Cluster-wide bindings — used to attach project ids to billing account list rows. */
export const useBillingAccountBindingListQuery = () =>
  useQuery({
    queryKey: billingQueryKeys.bindingsAll,
    queryFn: () => billingAccountBindingListQuery({ limit: 500 }),
    staleTime: 5 * 60 * 1000,
  });

export const useBillingAccountBindingListForOrgQuery = (orgName: string) =>
  useQuery({
    queryKey: billingQueryKeys.bindings(orgName),
    queryFn: () => billingAccountBindingListForOrgQuery(orgName),
    enabled: !!orgName,
    staleTime: 5 * 60 * 1000,
  });

export const usePaymentMethodListForOrgQuery = (orgName: string) =>
  useQuery({
    queryKey: billingQueryKeys.paymentMethods(orgName),
    queryFn: () => paymentMethodListForOrgQuery(orgName),
    enabled: !!orgName,
    staleTime: 5 * 60 * 1000,
  });

/** Every invoice in the organization; filter to an account with `getInvoicesForAccount`. */
export const useInvoiceListForOrgQuery = (orgName: string) =>
  useQuery({
    queryKey: billingQueryKeys.invoices(orgName),
    queryFn: () => invoiceListForOrgQuery(orgName),
    enabled: !!orgName,
    staleTime: 5 * 60 * 1000,
  });

/** Cluster-wide payment methods — used to attach Failed status on list views. */
export const usePaymentMethodListQuery = () =>
  useQuery({
    queryKey: billingQueryKeys.paymentMethodsAll,
    queryFn: () => paymentMethodListQuery({ limit: 500 }),
    staleTime: 5 * 60 * 1000,
  });

export const useOfferListQuery = (params?: ListQueryParams) =>
  useQuery({
    queryKey: billingQueryKeys.offers.list(params),
    queryFn: () => offerListQuery(params),
    staleTime: 5 * 60 * 1000,
  });

export const useOfferDetailQuery = (name: string) =>
  useQuery({
    queryKey: billingQueryKeys.offers.detail(name),
    queryFn: () => offerDetailQuery(name),
    enabled: !!name,
    staleTime: 5 * 60 * 1000,
  });

export const useServicePricingListQuery = (namespace?: string) =>
  useQuery({
    queryKey: billingQueryKeys.servicePricings.list(namespace ?? 'milo-system'),
    queryFn: () => servicePricingListQuery(namespace),
    staleTime: 5 * 60 * 1000,
  });

export const useBillingEntitlementForAccountQuery = (orgName: string, accountName: string) =>
  useQuery({
    queryKey: billingQueryKeys.entitlements.forAccount(orgName, accountName),
    queryFn: () => billingEntitlementForAccountQuery(orgName, accountName),
    enabled: !!orgName && !!accountName,
    staleTime: 5 * 60 * 1000,
  });

export const useCreateOfferMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateOfferInput) => createOffer(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: billingQueryKeys.offers.all });
    },
  });
};

export const useUpdateDraftOfferMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      name,
      ...input
    }: {
      name: string;
      displayName?: string;
      chargeTypes: CreateOfferInput['chargeTypes'];
      servicePricingRefs: CreateOfferInput['servicePricingRefs'];
      discount?: CreateOfferInput['discount'];
    }) => updateDraftOffer(name, input),
    onSuccess: async (_, variables) => {
      await queryClient.invalidateQueries({ queryKey: billingQueryKeys.offers.all });
      await queryClient.invalidateQueries({
        queryKey: billingQueryKeys.offers.detail(variables.name),
      });
    },
  });
};

export const usePublishOfferMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => publishOffer(name),
    onSuccess: async (_, name) => {
      await queryClient.invalidateQueries({ queryKey: billingQueryKeys.offers.all });
      await queryClient.invalidateQueries({ queryKey: billingQueryKeys.offers.detail(name) });
    },
  });
};

export const useUpdateOfferDisplayNameMutation = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, displayName }: { name: string; displayName: string }) =>
      updateOfferDisplayName(name, displayName),
    onSuccess: async (_, variables) => {
      await queryClient.invalidateQueries({ queryKey: billingQueryKeys.offers.all });
      await queryClient.invalidateQueries({
        queryKey: billingQueryKeys.offers.detail(variables.name),
      });
    },
  });
};

export const useSwitchBillingEntitlementOfferMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ entitlementName, offerName }: { entitlementName: string; offerName: string }) =>
      switchBillingEntitlementOffer(orgName, entitlementName, offerName),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: billingQueryKeys.entitlements.forAccount(orgName, accountName),
      });
    },
  });
};

const invalidateContractQueries = async (
  queryClient: ReturnType<typeof useQueryClient>,
  orgName: string,
  accountName: string
) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: billingQueryKeys.offers.all }),
    queryClient.invalidateQueries({
      queryKey: billingQueryKeys.servicePricings.list('milo-system'),
    }),
    queryClient.invalidateQueries({
      queryKey: billingQueryKeys.entitlements.forAccount(orgName, accountName),
    }),
    queryClient.invalidateQueries({ queryKey: billingQueryKeys.detail(orgName, accountName) }),
  ]);

/**
 * Puts the account on a contract: creates its fees and Offer, then points the
 * entitlement at the Offer with the contract's start date (midnight UTC). An
 * account without an entitlement gets one, carrying the contract.
 */
export const useSetUpContractMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<SetUpContractInput, 'orgName' | 'accountName'>) =>
      setUpContract({ ...input, orgName, accountName }),
    onSettled: async () => {
      await invalidateContractQueries(queryClient, orgName, accountName);
    },
  });
};

/**
 * Changes a contract's fees: a new Offer for the entitlement. Once the
 * contract has started, it applies from the next billing date.
 */
export const useChangeContractFeesMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<ChangeContractFeesInput, 'orgName' | 'accountName'>) =>
      changeContractFees({ ...input, orgName, accountName }),
    onSettled: async () => {
      await invalidateContractQueries(queryClient, orgName, accountName);
    },
  });
};

/** The account's draft contract, or null when it has none. */
export const useContractDraftQuery = (orgName: string, accountName: string) =>
  useQuery({
    queryKey: billingQueryKeys.offers.contractDraft(orgName, accountName),
    queryFn: () => contractDraftQuery(orgName, accountName),
    enabled: !!orgName && !!accountName,
  });

/**
 * Every Offer made for the account's contract: its current fees, the
 * versions before them and any draft. Under `offers.all`, so saving,
 * publishing or discarding a contract refetches it.
 */
export const useContractOffersQuery = (orgName: string, accountName: string) =>
  useQuery({
    queryKey: billingQueryKeys.offers.contractOffers(orgName, accountName),
    queryFn: () => contractOfferListQuery(orgName, accountName),
    enabled: !!orgName && !!accountName,
  });

/** Saves the account's draft contract, creating or updating it. */
export const useSaveContractDraftMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveContractDraftInput) => saveContractDraft(input),
    onSettled: async () => {
      await invalidateContractQueries(queryClient, orgName, accountName);
    },
  });
};

/** Publishes the account's draft contract as it is. */
export const usePublishContractDraftMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (draftName: string) => publishContractDraft(orgName, accountName, draftName),
    onSettled: async () => {
      await invalidateContractQueries(queryClient, orgName, accountName);
    },
  });
};

/** Discards the account's draft contract. Its fee pricings stay (see saveContractDraft). */
export const useDiscardContractDraftMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (draftName: string) => discardContractDraft(orgName, accountName, draftName),
    onSettled: async () => {
      await invalidateContractQueries(queryClient, orgName, accountName);
    },
  });
};

/**
 * Asks the invoicing provider what the account will be invoiced next.
 * `{ draft: true }` also leaves a draft in the provider's own system.
 */
export const usePreviewNextInvoiceMutation = (
  orgName: string,
  accountName: string,
  contractDraft?: ContractDraftPreview,
  chargeDraft?: string
) =>
  useMutation({
    mutationFn: (options?: { draft?: boolean }) =>
      previewNextInvoice(orgName, accountName, {
        draft: options?.draft,
        contractDraft,
        chargeDraft,
      }),
  });

export const useBillingArrangementListForOrgQuery = (orgName: string) =>
  useQuery({
    queryKey: billingQueryKeys.arrangements.forOrg(orgName),
    queryFn: () => billingArrangementListForOrgQuery(orgName, { limit: 500 }),
    enabled: !!orgName,
  });

/**
 * Granting, changing or ending payment terms also changes the billing
 * account's PaymentReady condition, so refresh both.
 */
const invalidateArrangementQueries = async (
  queryClient: ReturnType<typeof useQueryClient>,
  orgName: string,
  accountName: string
) => {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: billingQueryKeys.arrangements.forOrg(orgName) }),
    queryClient.invalidateQueries({ queryKey: billingQueryKeys.detail(orgName, accountName) }),
  ]);
};

export const useCreateBillingArrangementMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (spec: BillingArrangementSpec) => createBillingArrangement(orgName, spec),
    onSuccess: () => invalidateArrangementQueries(queryClient, orgName, accountName),
  });
};

export const usePatchBillingArrangementMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, patch }: { name: string; patch: ArrangementMergePatch }) =>
      patchBillingArrangement(orgName, name, patch),
    onSuccess: () => invalidateArrangementQueries(queryClient, orgName, accountName),
  });
};

// ─── Payment terms applications ──────────────────────────────────────────────

/**
 * While an application waits for a decision, check for one every few
 * seconds: billing's controller sets the phase shortly after staff decide,
 * and the customer can withdraw at any time.
 */
const PENDING_APPLICATION_POLL_MS = 5_000;

const pollWhilePending = (application: BillingArrangementApplication | undefined) =>
  application && getApplicationPhase(application) === 'Pending'
    ? PENDING_APPLICATION_POLL_MS
    : false;

/** Every organization's applications, for the review queue. */
export const useBillingArrangementApplicationListQuery = () =>
  useQuery({
    queryKey: billingQueryKeys.applications.list,
    queryFn: listAllBillingArrangementApplications,
    staleTime: 30 * 1000,
  });

export const useBillingArrangementApplicationListForOrgQuery = (orgName: string) =>
  useQuery({
    queryKey: billingQueryKeys.applications.forOrg(orgName),
    queryFn: () => billingArrangementApplicationListForOrgQuery(orgName, { limit: 500 }),
    enabled: !!orgName,
  });

export const useBillingArrangementApplicationDetailQuery = (
  orgName: string,
  applicationName: string
) =>
  useQuery({
    queryKey: billingQueryKeys.applications.detail(orgName, applicationName),
    queryFn: () => billingArrangementApplicationDetailQuery(orgName, applicationName),
    enabled: !!orgName && !!applicationName,
    refetchInterval: (query) => pollWhilePending(query.state.data),
  });

export const useBillingArrangementDeclineListForOrgQuery = (orgName: string) =>
  useQuery({
    queryKey: billingQueryKeys.declines.forOrg(orgName),
    queryFn: () => billingArrangementDeclineListForOrgQuery(orgName, { limit: 500 }),
    enabled: !!orgName,
  });

/**
 * A decision changes the application's phase, and approving also adds terms
 * and changes the account's PaymentReady condition, so refresh all of them.
 */
const invalidateApplicationQueries = async (
  queryClient: ReturnType<typeof useQueryClient>,
  orgName: string,
  accountName: string
) => {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: billingQueryKeys.applications.all }),
    queryClient.invalidateQueries({ queryKey: billingQueryKeys.declines.forOrg(orgName) }),
    invalidateArrangementQueries(queryClient, orgName, accountName),
  ]);
};

/** Approve an application by granting terms that name it. */
export const useApproveBillingArrangementApplicationMutation = (
  orgName: string,
  accountName: string
) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (spec: BillingArrangementSpec) => createBillingArrangement(orgName, spec),
    onSuccess: () => invalidateApplicationQueries(queryClient, orgName, accountName),
  });
};

export const useDeclineBillingArrangementApplicationMutation = (
  orgName: string,
  accountName: string
) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (spec: BillingArrangementDeclineSpec) =>
      createBillingArrangementDecline(orgName, spec),
    onSuccess: () => invalidateApplicationQueries(queryClient, orgName, accountName),
  });
};

// ─── Charges ─────────────────────────────────────────────────────────────────

/** The account's charges, and whether the API serves charges at all. */
export const useChargeListForAccountQuery = (orgName: string, accountName: string) =>
  useQuery({
    queryKey: billingQueryKeys.charges(orgName, accountName),
    queryFn: () => chargeListForAccountQuery(orgName, accountName),
    enabled: !!orgName && !!accountName,
    staleTime: 60 * 1000,
  });

export const useCreateChargeMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ spec, name }: { spec: ChargeSpec; name: string }) =>
      createCharge(orgName, spec, name),
    // Refreshed after a failure too: a create can land even when its
    // response is lost, and staff should see it before trying again.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: billingQueryKeys.charges(orgName, accountName) }),
  });
};

export const useChargeDraftListForAccountQuery = (orgName: string, accountName: string) =>
  useQuery({
    queryKey: billingQueryKeys.chargeDrafts(orgName, accountName),
    queryFn: () => chargeDraftListForAccountQuery(orgName, accountName),
    enabled: !!orgName && !!accountName,
    staleTime: 60 * 1000,
  });

/** Saves a charge draft: a new one, or the one read, as `draft`. */
export const useSaveChargeDraftMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      spec,
      draft,
      annotations,
    }: {
      spec: ChargeDraftSpec;
      draft?: ChargeDraft;
      /** Set annotations replace the draft's; undefined ones are removed. */
      annotations?: Record<string, string | undefined>;
    }) => saveChargeDraft(orgName, accountName, spec, draft, annotations),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: billingQueryKeys.chargeDrafts(orgName, accountName),
      }),
  });
};

export const useDeleteChargeDraftMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (draftName: string) => deleteChargeDraft(orgName, draftName),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: billingQueryKeys.chargeDrafts(orgName, accountName),
      }),
  });
};

export const useDeleteChargeMutation = (orgName: string, accountName: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (chargeName: string) => deleteCharge(orgName, chargeName),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: billingQueryKeys.charges(orgName, accountName) }),
  });
};
