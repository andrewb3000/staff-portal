import {
  getDiscountError,
  isOfferDiscountFormValid,
  type OfferDiscountFormValues,
} from '../lib/offer-discounts';
import { withPricingsSelected, type OfferItemsFormValues } from '../lib/offer-form';
import { PricingInfo } from './pricing-info';
import { BadgeState } from '@/components/badge';
import {
  formatChargeType,
  formatChargeTypes,
  getServicePricingDisplayName,
  getServicePricingSubtext,
  indexServicesByRef,
  resolveServicePricingCatalogService,
  summarizeServicePricing,
} from '@/features/billing/utils';
import { EMBEDDED_TABLE_HEADER_CELL_CLASS } from '@/features/milo';
import { useServiceListQuery } from '@/resources/request/client';
import { STATUS_ICONS } from '@/utils/config/icons.config';
import { Alert, AlertDescription, AlertTitle } from '@datum-cloud/datum-ui/alert';
import { Checkbox } from '@datum-cloud/datum-ui/checkbox';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { Input } from '@datum-cloud/datum-ui/input';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@datum-cloud/datum-ui/table';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { t } from '@lingui/core/macro';
import { Plural, Trans } from '@lingui/react/macro';
import type { ComMiloapisBillingV1Alpha1ServicePricing } from '@openapi/billing.miloapis.com/v1alpha1';
import { ChevronDown, ChevronRight, Tag } from 'lucide-react';
import { useMemo, useState } from 'react';

type ServicePricing = ComMiloapisBillingV1Alpha1ServicePricing;

/** The header's cells, stuck to the top of the table's scroller and opaque. */
const HEADER_CELL_CLASS = cn(EMBEDDED_TABLE_HEADER_CELL_CLASS, 'bg-table-surface-subtle');

/** The table's columns: the item, its charge type, its price and its discount. */
const COLUMNS = 4;

function ServicePricingListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div
      className="space-y-3 overflow-hidden rounded-sm border p-3"
      aria-busy="true"
      aria-label="Loading service pricings">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-start gap-2">
          <Skeleton className="mt-0.5 size-4 shrink-0 rounded" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-0.5">
            <Skeleton className="h-3.5 w-2/3 max-w-55" />
            <Skeleton className="h-3 w-16" />
          </div>
        </div>
      ))}
    </div>
  );
}

function ServicePricingEmptyState() {
  return (
    <div className="bg-muted/30 flex flex-col items-center gap-4 rounded-md border border-dashed px-6 py-8 text-center">
      <div className="bg-background flex size-11 items-center justify-center rounded-full border shadow-sm">
        <Tag className="text-muted-foreground size-5" />
      </div>

      <div className="flex max-w-md flex-col gap-2">
        <Text as="p" weight="medium">
          <Trans>No prices available yet</Trans>
        </Text>
        <Text as="p" textColor="muted" className="leading-relaxed">
          <Trans>
            Offers bundle prices that already exist as ServicePricings. Prices are ServicePricing
            manifests in each service&apos;s repo; once Flux applies them, refresh to select them
            here.
          </Trans>
        </Text>
      </div>

      <ol className="text-muted-foreground max-w-md list-decimal space-y-1.5 pl-5 text-left text-sm leading-relaxed">
        <li>
          <Trans>
            Add a ServicePricing manifest for this environment to the service&apos;s repo, and get
            billing&apos;s review.
          </Trans>
        </li>
        <li>
          <Trans>Wait for Flux to apply it, then refresh this page.</Trans>
        </li>
        <li>
          <Trans>Select the ServicePricings to include in your Offer.</Trans>
        </li>
      </ol>
    </div>
  );
}

function ServicePricingErrorState({ message }: { message?: string }) {
  return (
    <Alert variant="destructive">
      <STATUS_ICONS.alert className="size-4" />
      <AlertTitle>
        <Trans>Could not load service pricings</Trans>
      </AlertTitle>
      <AlertDescription>
        <p>
          <Trans>
            Check that you have permission to list ServicePricings, then try again. If IAM was just
            updated, wait a minute for PolicyBindings to reconcile.
          </Trans>
        </p>
        {message ? (
          <Text as="p" size="xs" className="mt-2 font-mono opacity-80">
            {message}
          </Text>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

function PercentageInput({
  value,
  placeholder,
  label,
  onChange,
}: {
  value: string;
  placeholder?: string;
  label: string;
  onChange: (next: string) => void;
}) {
  const error = getDiscountError(value);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <Input
          inputMode="numeric"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label}
          aria-invalid={Boolean(error)}
          className="h-8 w-16 text-right"
        />
        <Text size="sm" textColor="muted">
          %
        </Text>
      </div>
      {error ? (
        <Text as="p" size="xs" className="text-destructive whitespace-normal">
          {error}
        </Text>
      ) : null}
    </div>
  );
}

type PricingRow = {
  name: string;
  pricing: ServicePricing;
  displayName: string;
  /** Lower-case text a search is matched against. */
  haystack: string;
};

type PricingGroup = { key: string; title: string; rows: PricingRow[] };

/** The catalog's pricings by service, services in name order; those for no service go last. */
function groupPricings(
  pricings: ServicePricing[],
  servicesByRef: ReturnType<typeof indexServicesByRef>
): PricingGroup[] {
  const groups = pricings.reduce((byService, pricing) => {
    const service = resolveServicePricingCatalogService(pricing, servicesByRef);
    const key = pricing.spec?.serviceRef?.trim() ?? '';
    const title = service?.displayName ?? '';
    const name = pricing.metadata?.name ?? '';
    const displayName = getServicePricingDisplayName(pricing);
    const row: PricingRow = {
      name,
      pricing,
      displayName,
      haystack: [
        displayName,
        name,
        title,
        formatChargeType(pricing.spec?.chargeType ?? ''),
        pricing.spec?.description ?? '',
      ]
        .join(' ')
        .toLowerCase(),
    };
    const group = byService.get(key) ?? { key: key || 'none', title, rows: [] };
    return byService.set(key, { ...group, rows: [...group.rows, row] });
  }, new Map<string, PricingGroup>());
  return [...groups.values()]
    .map((group) => ({
      ...group,
      rows: [...group.rows].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    }))
    .sort(
      (a, b) =>
        Number(a.key === 'none') - Number(b.key === 'none') || a.title.localeCompare(b.title)
    );
}

type OfferPricingTableProps = {
  /** The catalog's pricings a Draft Offer can include. */
  pricings: ServicePricing[];
  value: OfferItemsFormValues;
  onChange: (next: OfferItemsFormValues) => void;
  /** The charge types saving would give the Offer; none while it can't be saved. */
  chargeTypes: string[];
  /** Included pricings that can't be found and stop the Offer being saved until removed. */
  blockingNames?: string[];
  isLoading?: boolean;
  isError?: boolean;
  errorMessage?: string;
};

/**
 * What a Draft Offer includes: the catalog's pricings by service, each with
 * its charge type and price. Staff tick the ones the Offer bills and can
 * give a ticked one its own discount; the general discount above the table
 * applies to the rest. The Offer's charge types aren't picked: they're the
 * types among what's ticked, shown under the table.
 *
 * A pricing a Draft already includes that isn't in the catalog can't be a
 * row, so it's listed above the table, where staff can remove it.
 *
 * Staff can search by name, ID, service or charge type, show only what's
 * ticked, and collapse a service. Tick all acts on the rows on screen.
 */
export function OfferPricingTable({
  pricings,
  value,
  onChange,
  chargeTypes,
  blockingNames = [],
  isLoading,
  isError,
  errorMessage,
}: OfferPricingTableProps) {
  const servicesQuery = useServiceListQuery();
  const servicesByRef = useMemo(
    () => indexServicesByRef(servicesQuery.data?.items ?? []),
    [servicesQuery.data?.items]
  );
  const groups = useMemo(() => groupPricings(pricings, servicesByRef), [pricings, servicesByRef]);
  const [search, setSearch] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  if (isLoading) return <ServicePricingListSkeleton />;
  if (isError) return <ServicePricingErrorState message={errorMessage} />;
  if (pricings.length === 0) return <ServicePricingEmptyState />;

  const selected = new Set(value.servicePricingNames);
  const catalogNames = new Set(pricings.map((pricing) => pricing.metadata?.name ?? ''));
  const selectedCount = value.servicePricingNames.filter((name) => catalogNames.has(name)).length;
  const notInCatalog = value.servicePricingNames.filter((name) => !catalogNames.has(name));
  const blocking = new Set(blockingNames);
  const discounts = value.discounts;
  // What an empty override inherits; an invalid general discount counts as none.
  const inherited = (getDiscountError(discounts.general) ? '' : discounts.general.trim()) || '0';
  const setDiscounts = (next: OfferDiscountFormValues) => onChange({ ...value, discounts: next });
  const setSelected = (names: string[], next: boolean) =>
    onChange(withPricingsSelected(value, names, next));

  // While searching or showing only what's ticked, every service with a
  // match is shown open.
  const query = search.trim().toLowerCase();
  const filtering = query !== '' || selectedOnly;
  const shown = groups
    .map((group) => ({
      ...group,
      title: group.title || t`Not for a service`,
      ticked: group.rows.filter((row) => selected.has(row.name)).length,
      visible: group.rows.filter(
        (row) =>
          (!query || row.haystack.includes(query)) && (!selectedOnly || selected.has(row.name))
      ),
      open: filtering || !collapsed.has(group.key),
    }))
    .filter((group) => group.visible.length > 0);
  const onScreen = shown.flatMap((group) => (group.open ? group.visible : []));
  const onScreenTicked = onScreen.filter((row) => selected.has(row.name)).length;
  const allChecked =
    onScreenTicked === 0
      ? false
      : onScreenTicked === onScreen.length
        ? true
        : ('indeterminate' as const);
  const toggleGroup = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex flex-col gap-2">
      {notInCatalog.length > 0 ? (
        <Alert variant="warning">
          <STATUS_ICONS.alert className="size-4" />
          <AlertTitle>
            <Plural
              value={notInCatalog.length}
              one="# service pricing on this Offer isn't in the catalog"
              other="# service pricings on this Offer aren't in the catalog"
            />
          </AlertTitle>
          <AlertDescription>
            <p>
              {blocking.size > 0 ? (
                <Trans>
                  The Offer can&apos;t be saved while a pricing marked below can&apos;t be found:
                  its charge type isn&apos;t known. Remove it, or wait for it to be back in the
                  catalog.
                </Trans>
              ) : (
                <Trans>
                  They stay on the Offer until you remove them. While one can&apos;t be found, the
                  Offer also keeps the charge types it was last saved with.
                </Trans>
              )}
            </p>
            <ul className="mt-2 flex flex-col gap-1">
              {notInCatalog.map((name) => (
                <li key={name} className="flex items-center gap-3">
                  <Text size="xs" className="font-mono break-all">
                    {name}
                  </Text>
                  {blocking.has(name) ? (
                    <Text size="xs" weight="medium">
                      <Trans>Blocks saving</Trans>
                    </Text>
                  ) : null}
                  <button
                    type="button"
                    className="text-xs font-medium underline"
                    onClick={() => setSelected([name], false)}>
                    <Trans>Remove</Trans>
                  </button>
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t`Search by name, service or charge type`}
          aria-label={t`Search service pricings`}
          className="h-9 w-full sm:w-72"
        />
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={selectedOnly}
            onCheckedChange={(next) => setSelectedOnly(next === true)}
          />
          <Trans>Only what&apos;s ticked</Trans>
        </label>
        <div className="flex items-center gap-2 sm:ml-auto">
          <Text
            size="sm"
            weight="medium"
            title={t`Applies to every service without its own discount`}>
            <Trans>General discount</Trans>
          </Text>
          <PercentageInput
            value={discounts.general}
            placeholder="0"
            label={t`General discount`}
            onChange={(general) => setDiscounts({ ...discounts, general })}
          />
        </div>
      </div>

      {/*
        relative: each Checkbox renders a hidden, absolutely positioned input.
        Without a positioned scroller those sit outside it at their row's
        unscrolled place, and stretch the page to the table's full height.
      */}
      <div className="dark:border-border border-table-line relative max-h-[60vh] overflow-auto rounded-sm border">
        <table className="w-full min-w-2xl table-fixed caption-bottom text-sm">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className={HEADER_CELL_CLASS}>
                {/* The title sits outside the checkbox, so clicking it doesn't tick every row. */}
                <div className="flex items-center gap-2">
                  <Checkbox
                    checked={allChecked}
                    disabled={onScreen.length === 0}
                    onCheckedChange={() =>
                      setSelected(
                        onScreen.map((row) => row.name),
                        allChecked !== true
                      )
                    }
                    aria-label={allChecked === true ? t`Untick all` : t`Tick all`}
                  />
                  <span>
                    <Trans>Item</Trans>
                  </span>
                </div>
              </TableHead>
              <TableHead className={cn(HEADER_CELL_CLASS, 'w-28')}>
                <Trans>Charge</Trans>
              </TableHead>
              <TableHead className={cn(HEADER_CELL_CLASS, 'w-72')}>
                <Trans>List price</Trans>
              </TableHead>
              <TableHead className={cn(HEADER_CELL_CLASS, 'w-28')}>
                <Trans>% off</Trans>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((group) => (
              <PricingGroupRows
                key={group.key}
                title={group.title}
                total={group.rows.length}
                ticked={group.ticked}
                rows={group.open ? group.visible : []}
                open={group.open}
                // A search shows every matching service open.
                onToggle={filtering ? undefined : () => toggleGroup(group.key)}
                selected={selected}
                discounts={discounts}
                inherited={inherited}
                onSelect={(name, next) => setSelected([name], next)}
                onOverride={(name, next) =>
                  setDiscounts({
                    ...discounts,
                    overrides: { ...discounts.overrides, [name]: next },
                  })
                }
              />
            ))}
            {shown.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={COLUMNS} className="py-6 text-center">
                  <Text size="sm" textColor="muted">
                    {query ? (
                      <Trans>No service pricing matches “{search.trim()}”.</Trans>
                    ) : (
                      <Trans>Nothing is ticked yet.</Trans>
                    )}
                  </Text>
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </table>
      </div>

      <Text as="p" size="xs" textColor="muted">
        <Plural
          value={selectedCount}
          one={`# of ${pricings.length} ticked`}
          other={`# of ${pricings.length} ticked`}
        />
        {chargeTypes.length > 0 ? (
          <>
            {' · '}
            <Trans>Charge types: {formatChargeTypes(chargeTypes)}</Trans>
          </>
        ) : null}
        {isOfferDiscountFormValid(discounts, value.servicePricingNames) ? null : (
          <span className="text-destructive">
            {' · '}
            <Trans>A discount needs fixing</Trans>
          </span>
        )}
      </Text>
    </div>
  );
}

function PricingGroupRows({
  title,
  total,
  ticked,
  rows,
  open,
  onToggle,
  selected,
  discounts,
  inherited,
  onSelect,
  onOverride,
}: {
  title: string;
  /** How many pricings the service has, before any search. */
  total: number;
  ticked: number;
  /** The rows to show: none while the service is collapsed. */
  rows: PricingRow[];
  open: boolean;
  /** Collapses or opens the service; unset while filtering. */
  onToggle?: () => void;
  selected: Set<string>;
  discounts: OfferDiscountFormValues;
  inherited: string;
  onSelect: (name: string, next: boolean) => void;
  onOverride: (name: string, next: string) => void;
}) {
  const heading = (
    <>
      <Text size="xs" weight="medium" textColor="muted">
        {title}
      </Text>
      <Text size="xs" textColor="muted">
        {' · '}
        <Trans>
          {ticked} of {total} ticked
        </Trans>
      </Text>
    </>
  );
  return (
    <>
      <TableRow className="bg-muted/40 hover:bg-muted/40">
        <TableCell colSpan={COLUMNS} className="px-4 py-1.5">
          {onToggle ? (
            <button
              type="button"
              className="flex w-full items-center gap-1.5 text-left"
              aria-expanded={open}
              onClick={onToggle}>
              <Icon
                icon={open ? ChevronDown : ChevronRight}
                size={14}
                className="text-muted-foreground"
              />
              {heading}
            </button>
          ) : (
            <div className="flex items-center gap-1.5">{heading}</div>
          )}
        </TableCell>
      </TableRow>
      {rows.map(({ name, pricing, displayName }) => {
        const isSelected = selected.has(name);
        const chargeType = pricing.spec?.chargeType ?? '';
        const subtext = getServicePricingSubtext(pricing, displayName);
        return (
          <TableRow key={name} data-state={isSelected ? 'selected' : undefined}>
            <TableCell className="px-4 align-top whitespace-normal">
              <label className="flex cursor-pointer items-start gap-2">
                <Checkbox
                  className="mt-0.5 shrink-0"
                  checked={isSelected}
                  onCheckedChange={(next) => onSelect(name, next === true)}
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <Text weight="medium">{displayName}</Text>
                  {subtext ? (
                    <Text size="xs" textColor="muted" className="font-mono break-all">
                      {subtext}
                    </Text>
                  ) : null}
                  <PricingInfo
                    description={pricing.spec?.description}
                    notes={pricing.spec?.notes}
                    clamp
                  />
                </span>
              </label>
            </TableCell>
            <TableCell className="px-4 align-top">
              {chargeType ? <BadgeState state={formatChargeType(chargeType)} /> : null}
            </TableCell>
            <TableCell className="px-4 align-top whitespace-normal">
              <Text size="sm" textColor="muted" className="tabular-nums">
                {summarizeServicePricing(pricing) ?? '—'}
              </Text>
            </TableCell>
            <TableCell className="px-4 align-top">
              {isSelected ? (
                <PercentageInput
                  value={discounts.overrides[name] ?? ''}
                  placeholder={inherited}
                  label={t`Discount for ${displayName}`}
                  onChange={(next) => onOverride(name, next)}
                />
              ) : null}
            </TableCell>
          </TableRow>
        );
      })}
    </>
  );
}
