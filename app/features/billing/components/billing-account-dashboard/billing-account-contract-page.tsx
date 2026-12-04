import { useAccountInvoices } from '../../hooks';
import {
  contractInvoiceDay,
  getContractFees,
  getContractState,
  offerBillsUsage,
  standardOfferState,
  unbilledOfferState,
  type ContractState,
} from '../../lib/contract';
import {
  accountContractFees,
  buildContractView,
  contractFeesVersion,
  contractInvoicesSince,
  contractUsageRates,
  contractVersions,
  getContractTerm,
  offerVersionPeriods,
  type ContractTerm,
} from '../../lib/contract-view';
import {
  DEFAULT_SERVICE_PRICING_NAMESPACE,
  getBillingAccountDisplayName,
  getEffectiveNetDays,
  indexServicesByRef,
  type BillingAccount,
} from '../../utils';
import { InvoicePreviewDialog } from './billing-account-contract-card';
import { InlineDate, TableRowsSkeleton } from './card-parts';
import { ContractFeesCard } from './contract-fees-card';
import { ContractUsageRatesCard } from './contract-usage-rates-card';
import { OfferVersionSelect } from './offer-version-select';
import { BadgeState } from '@/components/badge';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { SectionCard, TABLE_CARD_FRAME_CLASS, TableCard } from '@/features/milo';
import {
  useBillingAccountDetailQuery,
  useBillingDefaultOfferQuery,
  useBillingEntitlementForAccountQuery,
  useContractDraftQuery,
  useContractOffersQuery,
  useOfferDetailQuery,
  useServiceListQuery,
  useServicePricingListQuery,
} from '@/resources/request/client';
import { ACTION_ICONS, STATUS_ICONS } from '@/utils/config/icons.config';
import { billingAccountRoutes } from '@/utils/config/routes.config';
import { Alert, AlertDescription, AlertTitle } from '@datum-cloud/datum-ui/alert';
import { Button, LinkButton } from '@datum-cloud/datum-ui/button';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { ArrowRight, FilePenLine, FileSearch, Handshake } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router';

/** Where the contract's term stands, beside the page's title. */
function TermBadge({ phase }: { phase: ContractTerm['phase'] }) {
  switch (phase) {
    case 'MonthToMonth':
      return <BadgeState state="info" message={t`Month to month`} />;
    case 'Stopped':
      return <BadgeState state="pending" message={t`Stopped`} />;
    default:
      return <BadgeState state="active" message={t`In term`} />;
  }
}

/**
 * The account's saved draft, which bills nothing until it's published: a
 * draft contract, or a draft change of the contract's fees.
 */
function ContractDraftBanner({
  orgName,
  accountName,
  isFeeChange,
  savedAt,
}: {
  orgName: string;
  accountName: string;
  /** The account is on a contract, so the draft changes its fees. */
  isFeeChange: boolean;
  savedAt?: string;
}) {
  const saved = savedAt ? (
    <InlineDate date={savedAt} variant="absolute" format="MMM d, yyyy" />
  ) : null;
  return (
    <Alert variant="warning" className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Icon icon={FilePenLine} size={16} className="shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <AlertTitle>
          {isFeeChange ? (
            <Trans>Draft changes, not published</Trans>
          ) : (
            <Trans>Draft offer, not published</Trans>
          )}
        </AlertTitle>
        <AlertDescription>
          {isFeeChange ? (
            <Trans>The services below stay as they are until it&apos;s published.</Trans>
          ) : (
            <Trans>Nothing is billed from it until it&apos;s published.</Trans>
          )}
          {saved ? (
            <>
              {' '}
              <Trans>Saved {saved}.</Trans>
            </>
          ) : null}
        </AlertDescription>
      </div>
      <LinkButton
        as={Link}
        type="quaternary"
        theme="borderless"
        size="small"
        href={billingAccountRoutes.contract.edit(orgName, accountName)}
        icon={<Icon icon={ArrowRight} size={14} />}
        iconPosition="right">
        <Trans>Review draft</Trans>
      </LinkButton>
    </Alert>
  );
}

/**
 * The account's contract on a page of its own, read only: its term, every
 * fixed fee as a table row with when it bills, and the terms, usage rates
 * and invoices to come under it. Changes are made in the contract editor.
 *
 * The route loader fetched the account; the entitlement, the offer and the
 * invoices load on the client, as on the overview, and share its requests.
 * Render with `key` set to the account name.
 */
export function BillingAccountContractPage({
  orgName,
  loaderAccount,
}: {
  orgName: string;
  loaderAccount: BillingAccount;
}) {
  const accountName = loaderAccount.metadata?.name ?? '';
  // Fixed for the page's life, as on the overview.
  const [now] = useState(() => new Date());
  const accountQuery = useBillingAccountDetailQuery(orgName, accountName, loaderAccount);
  const account = accountQuery.data ?? loaderAccount;
  const entitlementQuery = useBillingEntitlementForAccountQuery(orgName, accountName);
  const entitlement = entitlementQuery.data ?? null;
  const contract = useMemo(() => getContractState(entitlement, now), [entitlement, now]);
  // Without a custom offer, the account is billed by its entitlement's
  // offer, shown the same way; without an entitlement, by none, and the
  // default offer new accounts get is shown in its place.
  const standard = useMemo(() => standardOfferState(entitlement, now), [entitlement, now]);
  const defaultOfferQuery = useBillingDefaultOfferQuery();
  const noEntitlement = !entitlementQuery.isLoading && !entitlementQuery.isError && !entitlement;
  const defaultOffer = defaultOfferQuery.data ?? '';
  const draftQuery = useContractDraftQuery(orgName, accountName);
  const draft = draftQuery.data;
  const [previewOpen, setPreviewOpen] = useState(false);
  const name = getBillingAccountDisplayName(account);
  const editUrl = billingAccountRoutes.contract.edit(orgName, accountName);
  const term = useMemo(() => getContractTerm(account), [account]);

  return (
    <div className="m-4 flex flex-col gap-4">
      <PageHeader
        title={
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{t`${name} offer`}</span>
            {contract && term ? <TermBadge phase={term.phase} /> : null}
            {standard ? (
              <BadgeState
                state="info"
                message={
                  entitlement?.spec?.offerRef?.name === defaultOffer
                    ? t`Default offer`
                    : t`Standard offer`
                }
              />
            ) : null}
          </span>
        }
        description={
          contract
            ? t`What this customer agreed to pay: each service and when it bills, and any usage rates on top.`
            : t`The offer this account is billed on, at its published prices: each service and when it bills, and any usage rates on top.`
        }
        actions={
          contract ? (
            <>
              <Button
                type="secondary"
                theme="outline"
                icon={<Icon icon={FileSearch} size={14} />}
                onClick={() => setPreviewOpen(true)}>
                {contract.started ? (
                  <Trans>Preview next invoice</Trans>
                ) : (
                  <Trans>Preview first invoice</Trans>
                )}
              </Button>
              <LinkButton
                as={Link}
                type="secondary"
                theme="solid"
                href={editUrl}
                icon={<Icon icon={ACTION_ICONS.edit} size={14} />}
                iconPosition="right">
                <Trans>Change services</Trans>
              </LinkButton>
            </>
          ) : standard ? (
            <>
              <Button
                type="secondary"
                theme="outline"
                icon={<Icon icon={FileSearch} size={14} />}
                onClick={() => setPreviewOpen(true)}>
                <Trans>Preview next invoice</Trans>
              </Button>
              <LinkButton
                as={Link}
                type="secondary"
                theme="solid"
                href={editUrl}
                icon={<Icon icon={ACTION_ICONS.edit} size={14} />}
                iconPosition="right">
                {draft ? <Trans>Edit draft offer</Trans> : <Trans>Set up custom offer</Trans>}
              </LinkButton>
            </>
          ) : undefined
        }
      />

      {draft ? (
        <ContractDraftBanner
          orgName={orgName}
          accountName={accountName}
          isFeeChange={Boolean(contract)}
          savedAt={draft.metadata?.creationTimestamp}
        />
      ) : null}

      {entitlementQuery.isLoading ? (
        <SectionCard contentClassName="p-0">
          <TableRowsSkeleton rows={5} />
        </SectionCard>
      ) : entitlementQuery.isError ? (
        <SectionCard>
          <EmptyState
            size="sm"
            icon={STATUS_ICONS.alert}
            title={<Trans>Couldn&apos;t load the account&apos;s offer</Trans>}
          />
        </SectionCard>
      ) : contract ? (
        <ContractDetails
          orgName={orgName}
          account={account}
          contract={contract}
          term={term}
          offerName={entitlement?.spec?.offerRef?.name ?? ''}
          now={now}
        />
      ) : standard ? (
        <ContractDetails
          orgName={orgName}
          account={account}
          contract={standard}
          term={null}
          offerName={entitlement?.spec?.offerRef?.name ?? ''}
          now={now}
        />
      ) : noEntitlement && defaultOffer ? (
        <>
          <Alert variant="warning">
            <Icon icon={STATUS_ICONS.alert} size={16} className="shrink-0" aria-hidden />
            <AlertTitle>
              <Trans>This account isn&apos;t billed yet</Trans>
            </AlertTitle>
            <AlertDescription>
              <Trans>
                It has no billing entitlement, so nothing is charged. New accounts are given the
                default offer, shown below as it would bill from today.
              </Trans>
            </AlertDescription>
          </Alert>
          <ContractDetails
            orgName={orgName}
            account={account}
            contract={unbilledOfferState(now)}
            term={null}
            offerName={defaultOffer}
            now={now}
          />
        </>
      ) : noEntitlement && defaultOfferQuery.isLoading ? (
        <SectionCard contentClassName="p-0">
          <TableRowsSkeleton rows={5} />
        </SectionCard>
      ) : (
        <SectionCard>
          <EmptyState
            icon={Handshake}
            title={<Trans>This account has no custom offer</Trans>}
            description={
              <Trans>
                It&apos;s billed from its offer, with no negotiated services or term. A custom offer
                adds services, a term and the customer&apos;s own rates.
              </Trans>
            }
            action={
              <LinkButton as={Link} type="secondary" theme="solid" size="small" href={editUrl}>
                {draft ? <Trans>Edit draft offer</Trans> : <Trans>Set up offer</Trans>}
              </LinkButton>
            }
          />
        </SectionCard>
      )}

      {previewOpen && (contract || standard) ? (
        <InvoicePreviewDialog
          orgName={orgName}
          account={account}
          firstInvoice={contract ? !contract.started : false}
          startedAt={contract?.started ? contract.startsAt : undefined}
          onClose={() => setPreviewOpen(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * The page's services and usage rates for the offer an account is billed
 * on: its contract, or, without one, its entitlement's offer read as a
 * contract that started when the entitlement was created (see
 * standardOfferState).
 */
function ContractDetails({
  orgName,
  account,
  contract,
  term,
  offerName,
  now,
}: {
  orgName: string;
  account: BillingAccount;
  contract: ContractState;
  term: ContractTerm | null;
  offerName: string;
  now: Date;
}) {
  const offerQuery = useOfferDetailQuery(offerName);
  const offer = offerQuery.data ?? null;
  const { invoices } = useAccountInvoices(orgName, account);
  const servicesQuery = useServiceListQuery();
  const servicesByRef = useMemo(
    () => indexServicesByRef(servicesQuery.data?.items ?? []),
    [servicesQuery.data?.items]
  );
  const serviceName = useCallback(
    (serviceRef: string) => servicesByRef.get(serviceRef)?.spec?.displayName || undefined,
    [servicesByRef]
  );

  // Billing publishes the contract's fees on the account; until it has,
  // they're the offer's, which then has to load first.
  const published = Boolean(account.status?.contract);
  const feesLoading = !published && offerQuery.isLoading;
  const feesMissing = !published && !offerQuery.isLoading && !offer;
  const invoiceDay = contractInvoiceDay(contract, account.spec?.paymentTerms);
  const billsUsage = account.status?.contract?.usageBilled ?? offerBillsUsage(offer);
  // The contract's Offers, one per published version of its fees: they say
  // whether the fees were changed after it started, and when it began.
  const accountName = account.metadata?.name ?? '';
  const contractOffers = useContractOffersQuery(orgName, accountName).data;
  const version = useMemo(
    () => contractFeesVersion({ contract, offerName, contractOffers, invoiceDay, now }),
    [contract, offerName, contractOffers, invoiceDay, now]
  );
  const invoicesSince = useMemo(
    () => contractInvoicesSince(contract.startsAt, contractOffers),
    [contract.startsAt, contractOffers]
  );
  const view = useMemo(
    () =>
      feesLoading || feesMissing
        ? null
        : buildContractView({
            startsAt: contract.startsAt,
            started: contract.started,
            fees: accountContractFees(account, offer),
            billsUsage,
            netDays: getEffectiveNetDays(account),
            invoiceDay,
            term,
            version,
            now,
          }),
    [feesLoading, feesMissing, contract, account, offer, billsUsage, invoiceDay, term, version, now]
  );

  // Every published version of the services, oldest first; one to pick
  // from once there's more than one. The newest is the page's default: the
  // version billed now, or the change waiting for its date.
  const versions = useMemo(() => {
    const chain = contractVersions({ contract, offerName, contractOffers, invoiceDay });
    return chain ? offerVersionPeriods(chain, now) : [];
  }, [contract, offerName, contractOffers, invoiceDay, now]);
  const [pickedName, setPickedName] = useState<string>();
  const newest = versions[versions.length - 1];
  const pickedIndex = versions.findIndex(
    (candidate) => candidate.name === pickedName && candidate !== newest
  );
  const picked = pickedIndex >= 0 ? versions[pickedIndex] : undefined;
  const versionPicker =
    versions.length > 1 && newest ? (
      <OfferVersionSelect
        versions={versions}
        value={picked?.name ?? newest.name}
        onChange={setPickedName}
      />
    ) : undefined;

  const pickedNext = picked ? versions[pickedIndex + 1] : undefined;
  // A version other than the newest, from its Offer's snapshot: its fees
  // scheduled from when it took effect to when the next one took over.
  const pickedView = useMemo(
    () =>
      picked
        ? buildContractView({
            startsAt: contract.startsAt,
            started: contract.started,
            fees: getContractFees(picked.offer),
            billsUsage: offerBillsUsage(picked.offer),
            netDays: getEffectiveNetDays(account),
            invoiceDay,
            term,
            version: {
              feesFrom: picked.from,
              amended: picked.from > contract.startsAt,
              pending: false,
              known: true,
            },
            until: pickedNext?.from,
            now,
          })
        : null,
    [picked, pickedNext, contract, account, invoiceDay, term, now]
  );

  // The list rate behind each of the customer's own usage rates, for the
  // version shown.
  const ratesOffer = picked?.offer ?? offer;
  const showsUsage = picked ? offerBillsUsage(picked.offer) : billsUsage;
  const pricingsQuery = useServicePricingListQuery(DEFAULT_SERVICE_PRICING_NAMESPACE);
  const usageRates = useMemo(
    () => contractUsageRates(ratesOffer, pricingsQuery.data?.items ?? []),
    [ratesOffer, pricingsQuery.data?.items]
  );

  return (
    <>
      {picked && pickedView ? (
        <ContractFeesCard
          // Its own filter, so a filter on another version doesn't carry over.
          key={picked.name}
          view={pickedView}
          contract={contract}
          invoiceDay={invoiceDay}
          invoices={invoices}
          invoicesSince={invoicesSince}
          serviceName={serviceName}
          versionPicker={versionPicker}
          shownVersion={{
            version: picked,
            next: pickedNext,
            onBack: () => setPickedName(undefined),
          }}
        />
      ) : view ? (
        <ContractFeesCard
          view={view}
          contract={contract}
          invoiceDay={invoiceDay}
          invoices={invoices}
          invoicesSince={invoicesSince}
          serviceName={serviceName}
          versionPicker={versionPicker}
        />
      ) : (
        <TableCard framed={false} title={<Trans>Services</Trans>}>
          <div className={TABLE_CARD_FRAME_CLASS}>
            {feesLoading ? (
              <TableRowsSkeleton rows={4} />
            ) : (
              <EmptyState
                size="sm"
                icon={STATUS_ICONS.alert}
                title={<Trans>Couldn&apos;t load the offer&apos;s services</Trans>}
              />
            )}
          </div>
        </TableCard>
      )}

      {/* Under the fees it's billed on top of, with the page's width for its columns. */}
      {showsUsage ? (
        <ContractUsageRatesCard
          rates={usageRates}
          isLoading={!picked && offerQuery.isLoading}
          serviceName={serviceName}
        />
      ) : null}
    </>
  );
}
