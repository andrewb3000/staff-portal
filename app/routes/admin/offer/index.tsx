import type { Route } from './+types/index';
import { BadgeState } from '@/components/badge';
import { DateTime } from '@/components/date';
import { DisplayName } from '@/components/display';
import { isContractResource } from '@/features/billing/lib/contract';
import {
  formatChargeTypes,
  formatLaunchStage,
  getOfferDisplayName,
} from '@/features/billing/utils';
import { ListColumnHeader, ListPage, ListTable } from '@/features/milo';
import { useBillingDefaultOfferQuery, useOfferListQuery } from '@/resources/request/client';
import { ACTION_ICONS } from '@/utils/config/icons.config';
import { offerRoutes } from '@/utils/config/routes.config';
import { metaObject } from '@/utils/helpers';
import { createColumnHelper } from '@/utils/table';
import { Button, LinkButton } from '@datum-cloud/datum-ui/button';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { ComMiloapisBillingV1Alpha1Offer } from '@openapi/billing.miloapis.com/v1alpha1';
import { useMemo, useState } from 'react';

export const meta: Route.MetaFunction = () => {
  return metaObject(t`Offers`);
};

const columnHelper = createColumnHelper<ComMiloapisBillingV1Alpha1Offer>();

export default function Page() {
  const tableQuery = useOfferListQuery({ limit: 500 });
  const defaultOfferQuery = useBillingDefaultOfferQuery();
  const defaultOfferName = defaultOfferQuery.data ?? '';
  // Contract offers are one account's each; they're listed only on request.
  const [showContracts, setShowContracts] = useState(false);
  const allOffers = tableQuery.data?.items;
  const contractCount = (allOffers ?? []).filter(isContractResource).length;
  const offers = useMemo(
    () => (showContracts ? allOffers : allOffers?.filter((offer) => !isContractResource(offer))),
    [allOffers, showContracts]
  );
  // Offer stages vary by catalog, so offer whichever ones are in use.
  const stageOptions = useMemo(
    () =>
      Array.from(new Set((offers ?? []).map((o) => o.spec?.launchStage).filter(Boolean)))
        .sort()
        .map((stage) => ({
          value: stage as string,
          label: (
            <BadgeState state={stage as string} message={formatLaunchStage(stage as string)} />
          ),
        })),
    [offers]
  );

  const columns = [
    columnHelper.accessor((row) => getOfferDisplayName(row), {
      id: 'name',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Name`} />,
      cell: ({ getValue, row }) => {
        const offerName = row.original.metadata?.name ?? '';
        return <DisplayName displayName={getValue()} to={offerRoutes.detail(offerName)} />;
      },
    }),
    columnHelper.accessor((row) => (row.metadata?.name ?? '') === defaultOfferName, {
      id: 'isDefault',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Default`} />,
      cell: ({ getValue }) =>
        getValue() && defaultOfferName ? <BadgeState state="Default" /> : '—',
    }),
    columnHelper.accessor((row) => row.spec?.launchStage ?? '', {
      id: 'launchStage',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Stage`} />,
      cell: ({ getValue }) => {
        const stage = getValue();
        return stage ? (
          <BadgeState state={stage} message={formatLaunchStage(stage)} />
        ) : (
          <BadgeState state="Unknown" />
        );
      },
    }),
    columnHelper.accessor((row) => formatChargeTypes(row.spec?.chargeTypes ?? []), {
      id: 'chargeTypes',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Charge types`} />,
      cell: ({ getValue }) => getValue() || '—',
    }),
    columnHelper.accessor((row) => row.status?.publishedAt, {
      id: 'publishedAt',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Published`} />,
      cell: ({ getValue }) => {
        const value = getValue();
        return value ? <DateTime date={value} /> : '—';
      },
    }),
    columnHelper.accessor('metadata.creationTimestamp', {
      id: 'metadata.creationTimestamp',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Created`} />,
      cell: ({ getValue }) => <DateTime date={getValue()} />,
    }),
  ];

  return (
    <ListPage>
      <ListTable
        loading={tableQuery.isLoading}
        error={tableQuery.error}
        data={offers ?? []}
        columns={columns}
        pageSize={50}
        layout="flush"
        getRowId={(row) => row.metadata?.name ?? ''}
        defaultSort={[{ id: 'metadata.creationTimestamp', desc: true }]}
        searchPlaceholder={t`Search offers...`}
        emptyMessage={t`No offers found.`}
        filterFields={[
          {
            id: 'name',
            label: t`Name`,
            type: 'text',
            accessor: (row) => `${getOfferDisplayName(row)} ${row.metadata?.name ?? ''}`,
          },
          {
            id: 'default',
            label: t`Default`,
            type: 'enum',
            accessor: (row) => String((row.metadata?.name ?? '') === defaultOfferName),
            options: [
              { value: 'true', label: t`Default` },
              { value: 'false', label: t`Not default` },
            ],
          },
          {
            id: 'stage',
            label: t`Stage`,
            type: 'enum',
            accessor: 'spec.launchStage',
            options: stageOptions,
          },
          {
            id: 'chargeTypes',
            label: t`Charge types`,
            type: 'text',
            accessor: (row) => formatChargeTypes(row.spec?.chargeTypes ?? []),
          },
          {
            id: 'published',
            label: t`Published`,
            type: 'date',
            accessor: 'status.publishedAt',
          },
          {
            id: 'created',
            label: t`Created`,
            type: 'date',
            accessor: 'metadata.creationTimestamp',
          },
        ]}
        actions={
          <>
            {contractCount > 0 ? (
              <Button
                type="quaternary"
                theme="borderless"
                size="xs"
                onClick={() => setShowContracts((show) => !show)}>
                {showContracts ? (
                  <Trans>Hide customer offers</Trans>
                ) : (
                  <Trans>Show customer offers ({contractCount})</Trans>
                )}
              </Button>
            ) : null}
            <LinkButton
              size="xs"
              theme="outline"
              href={offerRoutes.create()}
              icon={<ACTION_ICONS.add size={14} />}>
              <Trans>Create Offer</Trans>
            </LinkButton>
          </>
        }
        searchFn={(row, search) => {
          const q = search.trim().toLowerCase();
          if (!q) return true;
          const name = (row.metadata?.name ?? '').toLowerCase();
          const displayName = getOfferDisplayName(row).toLowerCase();
          const stage = (row.spec?.launchStage ?? '').toLowerCase();
          return name.includes(q) || displayName.includes(q) || stage.includes(q);
        }}
      />
    </ListPage>
  );
}
