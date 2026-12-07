import { useAccountInvoices, useContractNextInvoice } from '../../hooks';
import { formatUnitPrice, parseUnitPrice } from '../../lib/charges';
import {
  CONTRACT_CURRENCY,
  contractBillingDay,
  contractInvoiceDay,
  discountedFeeTotal,
  feeEndsAt,
  getContractFees,
  feeTotal,
  getContractState,
  offerBillsUsage,
  recurringTotals,
  type ContractState,
} from '../../lib/contract';
import {
  contractInvoiceSchedule,
  upcomingInvoices,
  type ScheduledInvoice,
} from '../../lib/contract-schedule';
import { invoiceForBillingDate } from '../../lib/contract-view';
import {
  DEFAULT_SERVICE_PRICING_NAMESPACE,
  formatMoney,
  getAccountCurrency,
  getEffectiveNetDays,
  indexServicesByRef,
  PAST_INVOICE_STATUS_BADGE,
  toPastInvoiceRow,
} from '../../utils';
import {
  billingTimingText,
  feeChargeText,
  periodsText,
  recurringTotalsText,
  supplyDateText,
} from '../contract-fee-text';
import { ContractScheduleList } from '../contract-schedule-list';
import { PricingInfo } from '../pricing-info';
import {
  BILLING_ACCOUNT_SECTION_IDS,
  CardMessage,
  InlineDate,
  PlanSection,
  SectionAnchor,
} from './card-parts';
import { BadgeState } from '@/components/badge';
import {
  useOfferDetailQuery,
  usePreviewNextInvoiceMutation,
  useServiceListQuery,
  useServicePricingListQuery,
  type ContractDraftPreview,
  type InvoiceRequest,
} from '@/resources/request/client';
import { ACTION_ICONS } from '@/utils/config/icons.config';
import { billingAccountRoutes } from '@/utils/config/routes.config';
import { Alert, AlertDescription, AlertTitle } from '@datum-cloud/datum-ui/alert';
import { Button, LinkButton } from '@datum-cloud/datum-ui/button';
import { Dialog } from '@datum-cloud/datum-ui/dialog';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { Text } from '@datum-cloud/datum-ui/typography';
import { i18n } from '@lingui/core';
import { plural, t } from '@lingui/core/macro';
import { Plural, Trans } from '@lingui/react/macro';
import type {
  ComMiloapisBillingV1Alpha1BillingAccount,
  ComMiloapisBillingV1Alpha1BillingEntitlement,
  ComMiloapisBillingV1Alpha1Offer,
} from '@openapi/billing.miloapis.com/v1alpha1';
import { CalendarClock, ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A date as fee details show it, e.g. "Feb 12, 2027" (UTC). */
const formatDate = (date: Date) =>
  date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

interface ContractCardProps {
  orgName: string;
  account: ComMiloapisBillingV1Alpha1BillingAccount;
  entitlement: ComMiloapisBillingV1Alpha1BillingEntitlement | null;
  now: Date;
  /** The next-invoice preview, opened from the page header. */
  previewOpen: boolean;
  onPreviewOpenChange: (open: boolean) => void;
  /** Shows the contract without the link to change its fees. */
  readOnly?: boolean;
}

/**
 * A negotiated contract on the account, in its Plan card: its fees, when it
 * starts and bills, and the next-invoice preview the page header opens.
 * Nothing for accounts without a contract, which the header's menu can set
 * one up for.
 */
export function BillingAccountContractCard({
  orgName,
  account,
  entitlement,
  now,
  previewOpen,
  onPreviewOpenChange,
  readOnly = false,
}: ContractCardProps) {
  const accountName = account.metadata?.name ?? '';
  const contract = getContractState(entitlement, now);
  const invoiceDay = contractInvoiceDay(contract, account.spec?.paymentTerms);
  const offerQuery = useOfferDetailQuery(entitlement?.spec?.offerRef?.name ?? '');

  return (
    <>
      {contract ? (
        <SectionAnchor id={BILLING_ACCOUNT_SECTION_IDS.contract}>
          <PlanSection
            title={<Trans>Offer</Trans>}
            action={
              readOnly ? undefined : (
                <LinkButton
                  type="quaternary"
                  theme="borderless"
                  size="small"
                  href={billingAccountRoutes.contract.edit(orgName, accountName)}
                  icon={<Icon icon={ACTION_ICONS.edit} size={14} />}
                  iconPosition="right">
                  <Trans>Change fees</Trans>
                </LinkButton>
              )
            }>
            <div className="flex flex-col gap-3">
              <ContractDates contract={contract} invoiceDay={invoiceDay} />
              {offerQuery.isLoading ? (
                <Skeleton className="h-10 w-full rounded" />
              ) : offerQuery.data ? (
                <>
                  <ContractFees
                    offer={offerQuery.data}
                    startsAt={contract.startsAt}
                    invoiceDay={invoiceDay}
                    summarize
                    chargedOneTime={contract.started}
                  />
                  <div className="border-t pt-3">
                    <ContractScheduleList
                      upcoming={upcomingInvoices(
                        contractInvoiceSchedule({
                          startsAt: contract.startsAt,
                          fees: getContractFees(offerQuery.data),
                          billsUsage: offerBillsUsage(offerQuery.data),
                          netDays: getEffectiveNetDays(account),
                          invoiceDay,
                        }),
                        now
                      )}
                    />
                  </div>
                </>
              ) : (
                <CardMessage className="py-0">
                  <Trans>Couldn&apos;t load the offer.</Trans>
                </CardMessage>
              )}
            </div>
          </PlanSection>
        </SectionAnchor>
      ) : null}

      {previewOpen ? (
        <InvoicePreviewDialog
          orgName={orgName}
          account={account}
          firstInvoice={contract ? !contract.started : false}
          startedAt={contract?.started ? contract.startsAt : undefined}
          onClose={() => onPreviewOpenChange(false)}
        />
      ) : null}
    </>
  );
}

function BillingDay({ contract, invoiceDay }: { contract: ContractState; invoiceDay?: number }) {
  const day = contractBillingDay(contract.startsAt, invoiceDay);
  if (invoiceDay && contract.billingDay === 'DayOfMonth') {
    return <Trans>Bills on day {day} of each month; the first month is prorated.</Trans>;
  }
  if (invoiceDay) {
    return (
      <Trans>
        Bills on day {day} of each month, the account&apos;s invoice day; the first month is
        prorated.
      </Trans>
    );
  }
  return day > 28 ? (
    <Trans>Bills on day {day} of each month, or the last day of shorter months.</Trans>
  ) : (
    <Trans>Bills on day {day} of each month.</Trans>
  );
}

function ContractDates({ contract, invoiceDay }: { contract: ContractState; invoiceDay?: number }) {
  const start = contract.startsAt.toISOString();
  return (
    <div className="flex flex-col gap-1">
      <Text size="sm" weight="medium">
        {contract.started ? (
          <Trans>
            Started{' '}
            <InlineDate date={start} variant="absolute" format="MMM d, yyyy" timezone="UTC" />
          </Trans>
        ) : (
          <Trans>
            Starts{' '}
            <InlineDate date={start} variant="absolute" format="MMM d, yyyy" timezone="UTC" />
          </Trans>
        )}
      </Text>
      <Text size="xs" textColor="muted">
        <BillingDay contract={contract} invoiceDay={invoiceDay} />
        {contract.started ? null : (
          <>
            {' '}
            <Trans>Until then the account is billed as before.</Trans>
          </>
        )}
      </Text>
      {contract.changeAt ? (
        <Text size="xs" textColor="warning">
          <Trans>
            New fees take effect on{' '}
            <InlineDate
              date={contract.changeAt.toISOString()}
              variant="absolute"
              format="MMM d, yyyy"
              timezone="UTC"
            />
            , the next billing date.
          </Trans>
        </Text>
      ) : null}
    </div>
  );
}

/** A fee's quantity and unit price, e.g. "4 port × $300.00", or null for one of it. */
const feeQuantityText = (fee: { amount: number; quantity: number; pricingUnit?: string }) => {
  const unitPrice = formatMoney(fee.amount, CONTRACT_CURRENCY);
  if (fee.pricingUnit) return `${fee.quantity} ${fee.pricingUnit} × ${unitPrice}`;
  return fee.quantity > 1 ? `${fee.quantity} × ${unitPrice}` : null;
};

/**
 * The offer's fees, each with what it charges and how often, what it's for,
 * a one-time fee's supply date, and its pricing's notes for staff.
 * `startsAt`, the contract's start, says when a fee with renewals ends, and
 * `invoiceDay` whether the contract bills on the account's invoice day
 * instead.
 */
export function ContractFees({
  offer,
  startsAt,
  invoiceDay,
  summarize = false,
  chargedOneTime = false,
}: {
  offer: ComMiloapisBillingV1Alpha1Offer;
  startsAt?: Date;
  invoiceDay?: number;
  /** Leads with what the recurring fees come to each period. */
  summarize?: boolean;
  /**
   * The contract has started, so its one-time fees are charged already:
   * they're kept closed under a line with their total.
   */
  chargedOneTime?: boolean;
}) {
  const allFees = getContractFees(offer);
  const oneTime = chargedOneTime ? allFees.filter((fee) => fee.chargeType === 'OneTime') : [];
  const fees = chargedOneTime ? allFees.filter((fee) => fee.chargeType !== 'OneTime') : allFees;
  const totals = recurringTotals(
    allFees.map((fee) => ({ ...fee, amount: discountedFeeTotal(fee), quantity: 1 }))
  );
  const recurring = recurringTotalsText({
    monthly: totals.monthly > 0 ? formatMoney(totals.monthly, CONTRACT_CURRENCY) : undefined,
    quarterly: totals.quarterly > 0 ? formatMoney(totals.quarterly, CONTRACT_CURRENCY) : undefined,
    annual: totals.annual > 0 ? formatMoney(totals.annual, CONTRACT_CURRENCY) : undefined,
  });
  const oneTimeTotal = formatMoney(
    oneTime.reduce((sum, fee) => sum + discountedFeeTotal(fee), 0),
    CONTRACT_CURRENCY
  );
  const discount = offer.spec?.discount?.percentage;
  const customRates = (offer.spec?.servicePricings ?? []).filter(
    (snapshot) => snapshot.spec?.chargeType === 'Usage' && snapshot.spec.basedOn
  ).length;
  const [oneTimeOpen, setOneTimeOpen] = useState(false);
  const servicesQuery = useServiceListQuery();
  const servicesByRef = useMemo(
    () => indexServicesByRef(servicesQuery.data?.items ?? []),
    [servicesQuery.data?.items]
  );
  // A customer's own fee is shown with the list fee's amount beside it.
  const pricingsQuery = useServicePricingListQuery(DEFAULT_SERVICE_PRICING_NAMESPACE);
  const listAmountByName = useMemo(
    () =>
      new Map(
        (pricingsQuery.data?.items ?? []).map((p) => [
          p.metadata?.name ?? '',
          Number.parseFloat(p.spec?.amount ?? ''),
        ])
      ),
    [pricingsQuery.data?.items]
  );
  // Notes aren't in the Offer's snapshot, which customers can read, so
  // they're the pricing's own.
  const notesByName = useMemo(
    () =>
      new Map(
        (pricingsQuery.data?.items ?? []).map((p) => [p.metadata?.name ?? '', p.spec?.notes])
      ),
    [pricingsQuery.data?.items]
  );
  return (
    <div className="flex flex-col gap-1.5">
      {summarize && recurring ? (
        <div className="flex items-baseline justify-between gap-3">
          <Text size="sm" weight="medium">
            <Trans>Recurring</Trans>
          </Text>
          <Text size="sm" weight="medium" className="text-right tabular-nums">
            {recurring}
          </Text>
        </div>
      ) : null}
      {allFees.length === 0 ? (
        <Text size="sm" textColor="muted">
          <Trans>This offer has no fixed fees.</Trans>
        </Text>
      ) : (
        <ul className="flex flex-col gap-1">
          {[...fees, ...(oneTimeOpen ? oneTime : [])].map((fee) => {
            // What the customer pays, after any discount; the full amount is
            // shown with the discount underneath.
            const total = formatMoney(discountedFeeTotal(fee), CONTRACT_CURRENCY);
            const listAmount = fee.basedOn ? listAmountByName.get(fee.basedOn) : undefined;
            const beforeDiscount = formatMoney(feeTotal(fee), CONTRACT_CURRENCY);
            const detail = [
              fee.sku ? t`SKU ${fee.sku}` : null,
              feeQuantityText(fee),
              listAmount !== undefined && !Number.isNaN(listAmount)
                ? t`list ${formatMoney(listAmount, CONTRACT_CURRENCY)}`
                : null,
              fee.discount ? t`${fee.discount}% off ${beforeDiscount}` : null,
              fee.servicePeriod ? supplyDateText(fee.servicePeriod) : null,
              fee.billingTiming ? billingTimingText(fee.billingTiming) : null,
              fee.periods ? periodsText(fee.periods, fee.interval) : null,
              fee.periods && startsAt
                ? t`until ${formatDate(feeEndsAt(startsAt, fee.interval, fee.periods, invoiceDay))}`
                : null,
              fee.serviceRef
                ? servicesByRef.get(fee.serviceRef)?.spec?.displayName || fee.serviceRef
                : null,
            ].filter(Boolean);
            return (
              <li key={fee.name} className="flex items-baseline justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                  <Text size="sm" className="truncate">
                    {fee.label}
                  </Text>
                  {detail.length > 0 ? (
                    <Text size="xs" textColor="muted" className="truncate">
                      {detail.join(' · ')}
                    </Text>
                  ) : null}
                  <PricingInfo
                    description={fee.description}
                    notes={notesByName.get(fee.name)}
                    clamp
                  />
                </div>
                <Text size="sm" className="shrink-0 tabular-nums">
                  {feeChargeText(total, fee)}
                </Text>
              </li>
            );
          })}
        </ul>
      )}
      {oneTime.length > 0 ? (
        <button
          type="button"
          className="flex items-center gap-1.5 text-left"
          aria-expanded={oneTimeOpen}
          onClick={() => setOneTimeOpen((open) => !open)}>
          <Icon
            icon={oneTimeOpen ? ChevronDown : ChevronRight}
            size={14}
            className="text-muted-foreground shrink-0"
          />
          <Text as="span" size="sm" textColor="muted">
            {plural(oneTime.length, {
              one: `# one-time fee · ${oneTimeTotal}, charged when the offer started`,
              other: `# one-time fees · ${oneTimeTotal}, charged when the offer started`,
            })}
          </Text>
        </button>
      ) : null}
      <Text size="xs" textColor="muted">
        {!offerBillsUsage(offer) ? (
          <Trans>Fixed fees only: usage isn&apos;t billed.</Trans>
        ) : customRates > 0 ? (
          <Plural
            value={customRates}
            one="Plus usage, at the customer's own rates for # meter."
            other="Plus usage, at the customer's own rates for # meters."
          />
        ) : (
          <Trans>Plus usage.</Trans>
        )}
        {discount ? (
          <>
            {' '}
            <Trans>{discount}% off.</Trans>
          </>
        ) : null}
      </Text>
    </div>
  );
}

/**
 * Asks the invoicing provider for the account's next invoice, and shows its
 * lines. Before a contract starts, that's the contract's first invoice; for
 * a draft contract, the first invoice it would have once published.
 */
export function InvoicePreviewDialog({
  orgName,
  account,
  firstInvoice,
  startedAt,
  contractDraft,
  onClose,
}: {
  orgName: string;
  account: ComMiloapisBillingV1Alpha1BillingAccount;
  firstInvoice: boolean;
  /** When the contract started, once it has: its first invoice is shown too. */
  startedAt?: Date;
  /** A draft contract to preview instead of the account's billing. */
  contractDraft?: ContractDraftPreview;
  onClose: () => void;
}) {
  const preview = usePreviewNextInvoiceMutation(
    orgName,
    account.metadata?.name ?? '',
    contractDraft
  );
  const { mutate } = preview;
  const [now] = useState(() => new Date());
  // The provider changes the subscription only when a change of fees takes
  // effect, so its preview of an invoice from then leaves the change out.
  const {
    invoice: estimate,
    changeAt: waitingChangeAt,
    isLoading: estimateLoading,
  } = useContractNextInvoice(orgName, account, now);
  const changeAt = contractDraft ? undefined : waitingChangeAt;
  const changeEstimate = changeAt && estimate && estimate.date >= changeAt ? estimate : undefined;
  useEffect(() => {
    mutate();
  }, [mutate]);

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <Dialog.Content className="sm:max-w-lg">
        <Dialog.Header
          title={
            contractDraft
              ? t`Draft offer's first invoice`
              : firstInvoice
                ? t`First invoice preview`
                : t`Next invoice preview`
          }
          description={
            contractDraft
              ? t`As if the draft were published. Nothing is published or sent to the customer.`
              : t`Nothing is sent to the customer.`
          }
        />
        <Dialog.Body className="px-5">
          {changeEstimate && changeAt ? (
            <ChangeEstimate
              invoice={changeEstimate}
              changeAt={changeAt}
              currency={getAccountCurrency(account)}
            />
          ) : changeAt && !estimate && !estimateLoading ? (
            // Without an estimate (the offer's versions couldn't be read),
            // billing's preview is shown alone, and said to leave the change out.
            <ChangeNotice changeAt={changeAt} />
          ) : null}
          {preview.isPending ? (
            <div className="flex flex-col gap-2" aria-busy="true">
              <Skeleton className="h-5 w-full rounded" />
              <Skeleton className="h-5 w-full rounded" />
              <Skeleton className="h-5 w-1/2 rounded" />
            </div>
          ) : preview.isError ? (
            <Text size="sm" textColor="muted">
              {preview.error instanceof Error
                ? preview.error.message
                : t`Couldn't preview the invoice.`}
            </Text>
          ) : preview.data ? (
            <>
              <PreviewResult request={preview.data} />
              {preview.data.status?.tax ? (
                <StripeDraft
                  orgName={orgName}
                  accountName={account.metadata?.name ?? ''}
                  contractDraft={contractDraft}
                />
              ) : null}
            </>
          ) : null}
          {startedAt ? (
            <ContractFirstInvoice orgName={orgName} account={account} startedAt={startedAt} />
          ) : null}
        </Dialog.Body>
        <Dialog.Footer>
          <Button type="quaternary" theme="borderless" onClick={onClose}>
            <Trans>Close</Trans>
          </Button>
        </Dialog.Footer>
      </Dialog.Content>
    </Dialog>
  );
}

/** How long after a contract starts its first invoice can still be on its way. */
const FIRST_INVOICE_WAIT_MS = 24 * 60 * 60 * 1000;

/**
 * The invoice the contract's first charges went on. OpenMeter invoices a
 * contract's setup fees and first month as it starts, so after the start the
 * preview only shows what comes next.
 *
 * It's picked out by date, as the Contract page matches a fee's last bill
 * (invoiceForBillingDate): issued on the start date or just after, for a
 * period that starts then. An invoice for no period isn't one, such as a
 * charge invoiced on its own that day. When none fits, nothing is called
 * the first invoice.
 */
function ContractFirstInvoice({
  orgName,
  account,
  startedAt,
}: {
  orgName: string;
  account: ComMiloapisBillingV1Alpha1BillingAccount;
  startedAt: Date;
}) {
  const { invoices, isLoading } = useAccountInvoices(orgName, account);
  const first = invoices
    ? invoiceForBillingDate(invoices, startedAt, { since: startedAt })
    : undefined;
  // Fixed while the dialog is open.
  const [openedAt] = useState(() => Date.now());
  const justStarted = openedAt - startedAt.getTime() < FIRST_INVOICE_WAIT_MS;
  const row = first ? toPastInvoiceRow(first) : null;
  const documentUri = first?.status?.documentUri;

  return (
    <div className="mt-4 flex flex-col gap-1 border-t pt-3">
      <Text size="xs" textColor="muted">
        <Trans>Already invoiced</Trans>
      </Text>
      {isLoading ? (
        <Skeleton className="h-5 w-full rounded" />
      ) : row ? (
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col">
            <Text size="sm" className="truncate">
              <Trans>First invoice</Trans>
            </Text>
            <Text size="xs" textColor="muted" className="truncate font-mono">
              {row.invoiceNumber}
            </Text>
            {first?.metadata?.creationTimestamp ? (
              <Text size="xs" textColor="muted">
                <Trans>
                  Issued{' '}
                  <InlineDate
                    date={first.metadata.creationTimestamp}
                    variant="absolute"
                    format="MMM d, yyyy"
                  />
                </Trans>
              </Text>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <BadgeState state={PAST_INVOICE_STATUS_BADGE[row.status]} message={row.statusLabel} />
            <Text size="sm" className="tabular-nums">
              {row.amount}
            </Text>
            {documentUri ? (
              <Button
                type="quaternary"
                theme="borderless"
                size="small"
                onClick={() => window.open(documentUri, '_blank', 'noopener,noreferrer')}>
                <Trans>Open</Trans>
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <Text size="sm" textColor="muted">
          {justStarted ? (
            <Trans>
              The first invoice hasn&apos;t come through yet. OpenMeter sends it a few minutes after
              the offer starts.
            </Trans>
          ) : (
            <Trans>
              Couldn&apos;t tell which invoice the offer&apos;s first charges went on. The
              account&apos;s invoices list them all.
            </Trans>
          )}
        </Text>
      )}
    </div>
  );
}

/**
 * Leaves the previewed invoice as a draft in Stripe, for staff to open in
 * the Stripe dashboard and see exactly what the customer will get. The draft
 * is never finalized or sent, and it's deleted after a day.
 */
function StripeDraft({
  orgName,
  accountName,
  contractDraft,
}: {
  orgName: string;
  accountName: string;
  contractDraft?: ContractDraftPreview;
}) {
  const draft = usePreviewNextInvoiceMutation(orgName, accountName, contractDraft);
  const url = draft.data?.status?.draft?.url;
  const message = draft.data?.status?.conditions?.find(
    (condition) => condition.type === 'Completed'
  )?.message;

  return (
    <div className="mt-4 flex flex-col gap-2 border-t pt-3">
      {url ? (
        <>
          <div>
            <Button
              type="secondary"
              theme="outline"
              size="small"
              onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>
              <Trans>Open the Stripe draft</Trans>
            </Button>
          </div>
          <Text size="xs" textColor="muted">
            <Trans>
              A draft in the Stripe dashboard, deleted after a day. Don&apos;t send or finalize it
              there.
            </Trans>
          </Text>
        </>
      ) : draft.isPending ? (
        <Text size="xs" textColor="muted" aria-busy="true">
          <Trans>Making a draft in Stripe…</Trans>
        </Text>
      ) : (
        <>
          <div>
            <Button
              type="secondary"
              theme="outline"
              size="small"
              onClick={() => draft.mutate({ draft: true })}>
              <Trans>Open as a Stripe draft</Trans>
            </Button>
          </div>
          <Text size="xs" textColor="muted">
            {draft.isError
              ? draft.error instanceof Error
                ? draft.error.message
                : t`Couldn't make a Stripe draft.`
              : draft.data
                ? message || t`Stripe didn't make a draft.`
                : t`See the invoice as Stripe will make it. Only staff with Stripe access can open it.`}
          </Text>
        </>
      )}
    </div>
  );
}

/**
 * The balance the provider carries onto the invoice, when there is one:
 * what the account already owes, such as an earlier invoice too small to
 * charge, or its credit. Then what's charged differs from the total.
 */
export function CarriedBalance({
  balance,
  amountDue,
  currency,
}: {
  balance?: string;
  amountDue?: string;
  currency: string | undefined;
}) {
  const carried = Number.parseFloat(balance ?? '');
  const due = Number.parseFloat(amountDue ?? '');
  if (!Number.isFinite(carried) || carried === 0 || !Number.isFinite(due)) return null;
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <Text size="sm">
          {carried > 0 ? <Trans>Owed from earlier invoices</Trans> : <Trans>Account credit</Trans>}
        </Text>
        <Text size="sm" className="tabular-nums">
          {formatMoney(carried, currency)}
        </Text>
      </div>
      <div className="flex items-baseline justify-between gap-3">
        <Text size="sm" weight="medium">
          <Trans>Amount due</Trans>
        </Text>
        <Text size="sm" weight="medium" className="tabular-nums">
          {formatMoney(due, currency)}
        </Text>
      </div>
    </>
  );
}

/**
 * A preview line's unit price, with every decimal place a charge's price
 * can have ("$26.480729"). One with more, such as a usage rate, is shown
 * to the cent as before.
 */
const previewUnitPrice = (unitAmount: string, currency: string) =>
  parseUnitPrice(unitAmount) !== null
    ? formatUnitPrice(unitAmount, currency)
    : formatMoney(Number.parseFloat(unitAmount), currency);

/** A billing date in the page's locale, e.g. "Jan 1, 2027" (UTC). */
const estimateDay = (date: Date) =>
  date.toLocaleDateString(i18n.locale || 'en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * Says a waiting change of fees isn't in billing's preview, for when it
 * can't be estimated: the preview under it is shown on its own.
 */
function ChangeNotice({ changeAt }: { changeAt: Date }) {
  const day = estimateDay(changeAt);
  return (
    <Alert variant="warning" className="mb-4">
      <Icon icon={CalendarClock} size={16} className="shrink-0" aria-hidden />
      <AlertTitle>
        <Trans>The offer changes on {day}</Trans>
      </AlertTitle>
      <AlertDescription>
        <Trans>
          Billing makes the change on that day, so the preview below doesn&apos;t include it yet.
          The portal couldn&apos;t estimate the invoice with the change.
        </Trans>
      </AlertDescription>
    </Alert>
  );
}

/**
 * The next invoice as the Offer page's schedule has it, for when a change of
 * fees takes effect on it: the provider makes the change only on that day,
 * so its own preview, under this, is the invoice without it. Each charge
 * with the period it's for; a fee in arrears cut short by the change is
 * charged for the part before it, prorated.
 */
function ChangeEstimate({
  invoice,
  changeAt,
  currency,
}: {
  invoice: ScheduledInvoice;
  changeAt: Date;
  /** The account's currency, which its invoices are in. */
  currency: string;
}) {
  const day = estimateDay(changeAt);
  const money = (amount: number) => formatMoney(amount, currency);
  return (
    <div className="mb-4 flex flex-col gap-3 border-b pb-4">
      <Alert variant="warning">
        <Icon icon={CalendarClock} size={16} className="shrink-0" aria-hidden />
        <AlertTitle>
          <Trans>The offer changes on {day}</Trans>
        </AlertTitle>
        <AlertDescription>
          <Trans>
            Billing makes the change on that day, so the preview below doesn&apos;t include it yet.
            This estimate, from the offer&apos;s schedule, does.
          </Trans>
        </AlertDescription>
      </Alert>
      <ul className="divide-border flex flex-col divide-y">
        {invoice.charges.map((charge) => {
          const last = charge.period ? new Date(charge.period.to.getTime() - DAY_MS) : undefined;
          return (
            <li
              key={`${charge.name}-${charge.period?.from.getTime() ?? 0}`}
              className="flex items-baseline justify-between gap-3 py-1.5">
              <div className="flex min-w-0 flex-col">
                <Text size="sm" className="truncate">
                  {charge.label}
                </Text>
                {charge.period && last ? (
                  <Text size="xs" textColor="muted">
                    {estimateDay(charge.period.from)} – {estimateDay(last)}
                    {charge.wholeTotal !== undefined ? (
                      <>
                        {' · '}
                        <Trans>part of the period, prorated</Trans>
                      </>
                    ) : null}
                  </Text>
                ) : null}
              </div>
              <Text size="sm" className="shrink-0 tabular-nums">
                {money(charge.total)}
              </Text>
            </li>
          );
        })}
      </ul>
      <div className="flex items-baseline justify-between gap-3 border-t pt-2">
        <Text size="sm" weight="medium">
          {invoice.billsUsage ? (
            <Trans>Estimated total before tax, plus usage</Trans>
          ) : (
            <Trans>Estimated total before tax</Trans>
          )}
        </Text>
        <Text size="sm" weight="medium" className="tabular-nums">
          {money(invoice.total)}
        </Text>
      </div>
      <Text size="xs" textColor="muted" className="pt-2">
        <Trans>The preview as billing has it now, without the change:</Trans>
      </Text>
    </div>
  );
}

function PreviewResult({ request }: { request: InvoiceRequest }) {
  const status = request.status;
  const completed = status?.conditions?.find((condition) => condition.type === 'Completed');
  const currency = status?.currencyCode || CONTRACT_CURRENCY;
  const lines = status?.lines ?? [];

  if (status?.phase === 'Failed' || lines.length === 0) {
    return (
      <Text size="sm" textColor="muted">
        {completed?.message || t`There's nothing to invoice yet.`}
      </Text>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <ul className="divide-border flex flex-col divide-y">
        {lines.map((line, index) => (
          <li
            key={`${line.description}-${index}`}
            className="flex items-baseline justify-between gap-3 py-1.5">
            <div className="flex min-w-0 flex-col">
              <Text size="sm" className="truncate">
                {line.description}
              </Text>
              {line.quantity && line.unitAmount ? (
                <Text size="xs" textColor="muted" className="tabular-nums">
                  {line.quantity} × {previewUnitPrice(line.unitAmount, currency)}
                </Text>
              ) : null}
              {line.period ? (
                <Text size="xs" textColor="muted">
                  <InlineDate
                    date={line.period.start}
                    variant="absolute"
                    format="MMM d, yyyy"
                    timezone="UTC"
                  />
                  {' – '}
                  <InlineDate
                    date={line.period.end}
                    variant="absolute"
                    format="MMM d, yyyy"
                    timezone="UTC"
                  />
                </Text>
              ) : null}
              {line.discount && Number.parseFloat(line.discount) > 0 ? (
                <Text size="xs" textColor="muted" className="tabular-nums">
                  <Trans>{formatMoney(Number.parseFloat(line.discount), currency)} discount</Trans>
                </Text>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-col items-end">
              <Text size="sm" className="tabular-nums">
                {formatMoney(Number.parseFloat(line.amount), currency)}
              </Text>
              {line.tax && Number.parseFloat(line.tax) > 0 ? (
                <Text size="xs" textColor="muted" className="tabular-nums">
                  <Trans>+ {formatMoney(Number.parseFloat(line.tax), currency)} tax</Trans>
                </Text>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <div className="flex items-baseline justify-between gap-3 border-t pt-2">
        <Text size="sm" weight={status?.tax ? undefined : 'medium'}>
          <Trans>Total before tax</Trans>
        </Text>
        <Text size="sm" weight={status?.tax ? undefined : 'medium'} className="tabular-nums">
          {formatMoney(Number.parseFloat(status?.total ?? '0'), currency)}
        </Text>
      </div>
      {status?.tax ? (
        <>
          <div className="flex items-baseline justify-between gap-3">
            <Text size="sm">
              <Trans>Tax</Trans>
            </Text>
            <Text size="sm" className="tabular-nums">
              {formatMoney(Number.parseFloat(status.tax), currency)}
            </Text>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <Text size="sm" weight="medium">
              <Trans>Total</Trans>
            </Text>
            <Text size="sm" weight="medium" className="tabular-nums">
              {formatMoney(Number.parseFloat(status.totalWithTax ?? status.total ?? '0'), currency)}
            </Text>
          </div>
        </>
      ) : null}
      <CarriedBalance
        balance={status?.startingBalance}
        amountDue={status?.amountDue}
        currency={currency}
      />
      {completed?.message ? (
        <Text size="xs" textColor="muted">
          {completed.message}
        </Text>
      ) : null}
    </div>
  );
}
