import { getContractState } from '../lib/contract';
import type { ScheduledInvoice } from '../lib/contract-schedule';
import { contractNextInvoice } from '../lib/contract-view';
import type { BillingAccount } from '../utils';
import {
  useBillingEntitlementForAccountQuery,
  useContractOffersQuery,
  useOfferDetailQuery,
} from '@/resources/request/client';
import { useMemo } from 'react';

export interface ContractNextInvoice {
  /**
   * The next invoice's fixed charges, by the Offer page's schedule: an
   * estimate. Unset until known, and when it can't be worked out.
   */
  invoice?: ScheduledInvoice;
  /** Still loading what the estimate needs. */
  isLoading: boolean;
  /**
   * When a change of the contract's fees takes effect, while it's still to
   * come. Until then billing's own preview doesn't know about it.
   */
  changeAt?: Date;
}

/**
 * The account's next contract invoice as the Offer page works it out (see
 * contractNextInvoice), sharing its requests. Nothing for an account without
 * a contract. While a change of fees waits for its date, it waits for the
 * contract's versions too, so it never counts half the invoice.
 */
export function useContractNextInvoice(
  orgName: string,
  account: BillingAccount,
  now: Date
): ContractNextInvoice {
  const accountName = account.metadata?.name ?? '';
  const entitlementQuery = useBillingEntitlementForAccountQuery(orgName, accountName);
  const contract = useMemo(
    () => getContractState(entitlementQuery.data ?? null, now),
    [entitlementQuery.data, now]
  );
  const offerName = contract ? (entitlementQuery.data?.spec?.offerRef?.name ?? '') : '';
  const offerQuery = useOfferDetailQuery(offerName);
  const contractOffersQuery = useContractOffersQuery(orgName, accountName);
  const contractOffers = contractOffersQuery.data;
  const offersLoading = contractOffersQuery.isLoading;
  const loading = entitlementQuery.isLoading || offerQuery.isLoading;
  return useMemo((): ContractNextInvoice => {
    if (!contract || !offerQuery.data) return { isLoading: loading };
    const changeAt = contract.changeAt && contract.changeAt > now ? contract.changeAt : undefined;
    if (changeAt && offersLoading) return { changeAt, isLoading: true };
    // Unreadable offers leave contractOffers unset: while a change waits,
    // that means no estimate, rather than half of one.
    const invoice = contractNextInvoice({
      account,
      contract,
      offer: offerQuery.data,
      offerName,
      contractOffers,
      now,
    });
    return {
      ...(invoice ? { invoice } : {}),
      ...(changeAt ? { changeAt } : {}),
      isLoading: false,
    };
  }, [contract, offerQuery.data, offerName, contractOffers, offersLoading, loading, account, now]);
}
