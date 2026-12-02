import { getOrganizationDetailMetadata, useOrganizationDetailData } from '../../shared';
import type { Route } from './+types/usage';
import { QuotaBucketList, useOrgQuotaLimitChange } from '@/features/quota';
import { useOrgQuotaBucketsEnrichedQuery } from '@/resources/request/client';
import { metaObject } from '@/utils/helpers';
import { Trans } from '@lingui/react/macro';

export const handle = {
  breadcrumb: () => <Trans>Usage</Trans>,
};

export const meta: Route.MetaFunction = ({ matches }) => {
  const { organizationName } = getOrganizationDetailMetadata(matches);
  return metaObject(`Usage - ${organizationName}`);
};

export default function Page() {
  const data = useOrganizationDetailData();
  const orgName = data.metadata?.name ?? '';
  const tableQuery = useOrgQuotaBucketsEnrichedQuery(orgName);
  const limitChange = useOrgQuotaLimitChange(orgName);

  return (
    <QuotaBucketList
      data={tableQuery.data?.items ?? []}
      loading={tableQuery.isLoading}
      resourceGrants={limitChange.resourceGrants}
      grantsError={limitChange.isError}
      changeLimitFn={limitChange.changeLimit}
    />
  );
}
