import { CONTRACT_CURRENCY, isContractResource } from '../../lib/contract';
import { getOfferOverrides, type PriceOverride } from '../../lib/offer-overrides';
import {
  getEntitlementActiveSince,
  getOfferPricingCount,
  getOfferServices,
} from '../../lib/offer-summary';
import {
  DEFAULT_SERVICE_PRICING_NAMESPACE,
  formatLaunchStage,
  formatMoney,
  getOfferDisplayName,
  indexServicesByRef,
  type BillingAccount,
  type BillingEntitlement,
} from '../../utils';
import { feeChargeText, rateSlotText } from '../contract-fee-text';
import {
  BILLING_ACCOUNT_SECTION_IDS,
  CardQueryState,
  InlineDate,
  PlanSection,
  SectionAnchor,
} from './card-parts';
import { BadgeState } from '@/components/badge';
import { DialogForm } from '@/components/dialog';
import { toastUnreportedError } from '@/components/error/toast-unreported-error';
import {
  useBillingEntitlementForAccountQuery,
  useOfferDetailQuery,
  useOfferListQuery,
  useServiceListQuery,
  useServicePricingListQuery,
  useSwitchBillingEntitlementOfferMutation,
} from '@/resources/request/client';
import { offerRoutes, serviceCatalogRoutes } from '@/utils/config/routes.config';
import { Button } from '@datum-cloud/datum-ui/button';
import { Form } from '@datum-cloud/datum-ui/form';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Text } from '@datum-cloud/datum-ui/typography';
import { t } from '@lingui/core/macro';
import { Plural, Trans } from '@lingui/react/macro';
import type { ComMiloapisBillingV1Alpha1Offer } from '@openapi/billing.miloapis.com/v1alpha1';
import { ArrowRight } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { z } from 'zod';

interface OfferCardProps {
  orgName: string;
  account: BillingAccount;
  /** The switch dialog, held by the page so its header can open it too. */
  switchOpen: boolean;
  onSwitchOpenChange: (open: boolean) => void;
  /** Shows the offer without the button to switch it. */
  readOnly?: boolean;
}

/**
 * The account's active offer, and a dialog to switch it to another
 * published (GA) offer.
 */
export function BillingAccountOfferCard({
  orgName,
  account,
  switchOpen,
  onSwitchOpenChange,
  readOnly = false,
}: OfferCardProps) {
  const accountName = account.metadata?.name ?? '';
  const entitlementQuery = useBillingEntitlementForAccountQuery(orgName, accountName);
  const entitlement = entitlementQuery.data ?? null;
  const switchDialog = entitlement ? (
    <SwitchOfferDialog
      orgName={orgName}
      accountName={accountName}
      entitlement={entitlement}
      open={switchOpen}
      onOpenChange={onSwitchOpenChange}
    />
  ) : null;

  // A contract's offer is the contract itself, which its own section shows:
  // repeating it here by its resource name adds nothing. The header's menu
  // still switches the account off it.
  if (entitlement?.spec?.contract) return switchDialog;

  return (
    <SectionAnchor id={BILLING_ACCOUNT_SECTION_IDS.offer}>
      <PlanSection
        title={<Trans>Offer</Trans>}
        action={
          entitlement && !readOnly ? (
            <Button
              type="quaternary"
              theme="borderless"
              size="small"
              onClick={() => onSwitchOpenChange(true)}
              icon={<Icon icon={ArrowRight} size={14} />}
              iconPosition="right">
              <Trans>Switch offer</Trans>
            </Button>
          ) : undefined
        }>
        <CardQueryState
          isLoading={entitlementQuery.isLoading}
          isError={entitlementQuery.isError}
          isEmpty={!entitlement}
          skeleton={
            <div className="flex flex-col gap-1.5" aria-busy="true">
              <Skeleton className="h-5 w-40 rounded" />
              <Skeleton className="h-3 w-28 rounded" />
            </div>
          }
          error={<Trans>Couldn&apos;t load the account&apos;s offer</Trans>}
          empty={
            <Trans>
              No BillingEntitlement found for this account. New accounts pick up the default Offer
              automatically when catalog defaults are configured.
            </Trans>
          }>
          {entitlement ? <ActiveOffer entitlement={entitlement} /> : null}
        </CardQueryState>
      </PlanSection>
      {switchDialog}
    </SectionAnchor>
  );
}

/** Most service chips before the rest collapse into "+N more". */
const MAX_SERVICES = 6;

function ActiveOffer({ entitlement }: { entitlement: BillingEntitlement }) {
  const offerName = entitlement.spec?.offerRef?.name ?? '';
  const offerQuery = useOfferDetailQuery(offerName);
  const servicesQuery = useServiceListQuery();
  const servicesByRef = useMemo(
    () => indexServicesByRef(servicesQuery.data?.items ?? []),
    [servicesQuery.data?.items]
  );
  const offer = offerQuery.data;
  const services = useMemo(
    () => (offer ? getOfferServices(offer, servicesByRef) : []),
    [offer, servicesByRef]
  );
  const activeSince = getEntitlementActiveSince(entitlement);
  const launchStage = offer?.spec?.launchStage ?? '';
  const discount = offer?.spec?.discount?.percentage;
  const pricingCount = offer ? getOfferPricingCount(offer) : 0;

  if (!offerName) return <Text size="sm">—</Text>;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={offerRoutes.detail(offerName)}
            className="text-primary text-lg font-medium hover:underline">
            {offer ? getOfferDisplayName(offer) : offerName}
          </Link>
          {launchStage ? (
            <BadgeState state={launchStage} message={formatLaunchStage(launchStage)} />
          ) : null}
        </div>
        <Text size="xs" textColor="muted">
          <span className="font-mono">{offerName}</span>
          {activeSince ? (
            <>
              {' · '}
              <Trans>
                active since{' '}
                <InlineDate date={activeSince} variant="absolute" format="MMM d, yyyy" />
              </Trans>
            </>
          ) : null}
        </Text>
      </div>

      {offerQuery.isLoading ? (
        <Skeleton className="h-6 w-full rounded" />
      ) : offer ? (
        <div className="flex flex-col gap-2 border-t pt-3">
          <Text size="xs" textColor="muted">
            <Plural value={pricingCount} one="# price" other="# prices" />
            {discount ? (
              <>
                {' · '}
                <Trans>{discount}% off</Trans>
              </>
            ) : null}
          </Text>
          {services.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5" aria-label={t`Services included`}>
              {services.slice(0, MAX_SERVICES).map((service) => (
                <li key={service.catalogName}>
                  <Link
                    to={serviceCatalogRoutes.detail(service.catalogName)}
                    className="border-border bg-background hover:border-foreground/30 inline-flex rounded-md border px-2 py-0.5 transition-colors">
                    <Text as="span" size="xs">
                      {service.displayName}
                    </Text>
                  </Link>
                </li>
              ))}
              {services.length > MAX_SERVICES ? (
                <li>
                  <Link
                    to={offerRoutes.detail(offerName)}
                    className="text-muted-foreground inline-flex px-1 py-0.5 hover:underline">
                    <Text as="span" size="xs" textColor="muted">
                      <Trans>+{services.length - MAX_SERVICES} more</Trans>
                    </Text>
                  </Link>
                </li>
              ) : null}
            </ul>
          ) : null}
          <CustomerPricing offer={offer} />
        </div>
      ) : null}
    </div>
  );
}

/** A fee's amount as a price, e.g. "$250.00 / month". */
const overrideFeePrice = (override: PriceOverride, amount: string) =>
  feeChargeText(formatMoney(Number.parseFloat(amount), CONTRACT_CURRENCY), {
    chargeType: override.chargeType === 'OneTime' ? 'OneTime' : 'Recurring',
    interval: override.interval,
  });

/** A usage rate as a price, e.g. "$0.00001 per vcpu-second". */
const ratePrice = (amount: string, unit?: string) => {
  const price = `$${amount}`;
  return unit ? t`${price} per ${unit}` : price;
};

/** What an override charges, and what to say under it. */
const overrideLines = (override: PriceOverride): { price: string; detail: string[] } => {
  const discount = override.discount ? t`${override.discount}% off` : null;
  const detail: string[] = [];
  let price = discount ?? '';
  const rates = override.rates ?? [];
  const unit = override.pricingUnit;
  if (override.fee) {
    price = overrideFeePrice(override, override.fee.amount);
    if (override.fee.listAmount) {
      const listPrice = overrideFeePrice(override, override.fee.listAmount);
      detail.push(t`list ${listPrice}`);
    }
  } else if (rates.length === 1 && Object.keys(rates[0].label).length === 0) {
    price = ratePrice(rates[0].amount, unit);
    if (rates[0].listAmount) {
      const listPrice = ratePrice(rates[0].listAmount, unit);
      detail.push(t`list ${listPrice}`);
    }
  } else if (rates.length > 0) {
    const count = rates.length;
    price = count === 1 ? t`1 customer rate` : t`${count} customer rates`;
    for (const rate of rates) {
      const what = rateSlotText(rate.label);
      const amount = ratePrice(rate.amount, unit);
      if (rate.listAmount) {
        const listPrice = ratePrice(rate.listAmount, unit);
        detail.push(t`${what}: ${amount} (list ${listPrice})`);
      } else {
        detail.push(t`${what}: ${amount}`);
      }
    }
  }
  if (discount && price !== discount) detail.push(discount);
  return { price, detail };
};

/**
 * Where the Offer's prices differ from the price list: a customer's own fee
 * amounts and usage rates, each with the list price beside it, and
 * discounts on one price. Hidden when there are none.
 */
function CustomerPricing({ offer }: { offer: ComMiloapisBillingV1Alpha1Offer }) {
  const pricingsQuery = useServicePricingListQuery(DEFAULT_SERVICE_PRICING_NAMESPACE);
  const overrides = useMemo(
    () => getOfferOverrides(offer, pricingsQuery.data?.items ?? []),
    [offer, pricingsQuery.data?.items]
  );
  if (overrides.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5 border-t pt-3">
      <Text size="sm" weight="medium">
        <Trans>Customer pricing</Trans>
      </Text>
      <ul className="flex flex-col gap-1.5">
        {overrides.map((override) => {
          const { price, detail } = overrideLines(override);
          return (
            <li key={override.name} className="flex items-baseline justify-between gap-3">
              <div className="flex min-w-0 flex-col">
                <Text size="sm" className="truncate">
                  {override.label}
                </Text>
                {detail.map((line) => (
                  <Text key={line} size="xs" textColor="muted">
                    {line}
                  </Text>
                ))}
              </div>
              <Text size="sm" className="shrink-0 tabular-nums">
                {price}
              </Text>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const switchOfferSchema = z.object({ offerName: z.string().min(1) });

function SwitchOfferDialog({
  orgName,
  accountName,
  entitlement,
  open,
  onOpenChange,
}: {
  orgName: string;
  accountName: string;
  entitlement: BillingEntitlement;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const activeOfferName = entitlement.spec?.offerRef?.name ?? '';
  const entitlementName = entitlement.metadata?.name ?? '';
  const offersQuery = useOfferListQuery({ limit: 500 });
  const switchMutation = useSwitchBillingEntitlementOfferMutation(orgName, accountName);

  const switchableOffers = useMemo(
    () =>
      (offersQuery.data?.items ?? []).filter(
        (offer) =>
          offer.spec?.launchStage === 'GA' &&
          (offer.spec?.servicePricings?.length ?? 0) > 0 &&
          !offer.metadata?.deletionTimestamp &&
          offer.metadata?.name !== activeOfferName &&
          // Other accounts' contract offers are theirs alone.
          !isContractResource(offer)
      ),
    [offersQuery.data?.items, activeOfferName]
  );

  const handleSubmit = async ({ offerName }: z.infer<typeof switchOfferSchema>) => {
    if (!entitlementName) return;
    try {
      await switchMutation.mutateAsync({ entitlementName, offerName });
      toast.success(t`Offer switched`);
    } catch (err) {
      // The API client already shows the error toast.
      toastUnreportedError(err);
      throw err; // keep the dialog open
    }
  };

  return (
    <DialogForm
      // Remount on each open so the picker starts empty.
      key={open ? 'open' : 'closed'}
      open={open}
      onOpenChange={onOpenChange}
      title={t`Switch Offer`}
      description={t`Move this billing account to another published Offer. The customer's plan and quota grants update on reconcile.`}
      submitText={t`Switch`}
      cancelText={t`Cancel`}
      schema={switchOfferSchema}
      defaultValues={{ offerName: '' }}
      onSubmit={handleSubmit}>
      {offersQuery.isLoading ? (
        <Skeleton className="h-9 w-full rounded" />
      ) : switchableOffers.length === 0 ? (
        <Text size="sm" textColor="muted">
          <Trans>No other published Offers are available to switch to.</Trans>
        </Text>
      ) : (
        <Form.Field name="offerName" label={t`Offer`} required>
          <Form.Select placeholder={t`Select a GA Offer`}>
            {switchableOffers.map((offer) => {
              const name = offer.metadata?.name ?? '';
              return (
                <Form.SelectItem key={name} value={name}>
                  {getOfferDisplayName(offer)} ({name})
                </Form.SelectItem>
              );
            })}
          </Form.Select>
        </Form.Field>
      )}
    </DialogForm>
  );
}
