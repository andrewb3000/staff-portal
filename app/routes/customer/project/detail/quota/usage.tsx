import { getProjectDetailMetadata, useProjectDetailData } from '../../shared';
import type { Route } from './+types/usage';
import { QuotaBucketList, useProjectQuotaLimitChange } from '@/features/quota';
import { useProjectQuotaBucketsEnrichedQuery } from '@/resources/request/client';
import { metaObject } from '@/utils/helpers';
import { Trans } from '@lingui/react/macro';

export const handle = {
  breadcrumb: () => <Trans>Usage</Trans>,
};

export const meta: Route.MetaFunction = ({ matches }) => {
  const { projectName } = getProjectDetailMetadata(matches);
  return metaObject(`Usage - ${projectName}`);
};

export default function Page() {
  const { project } = useProjectDetailData();
  const projectName = project?.metadata?.name ?? '';
  const tableQuery = useProjectQuotaBucketsEnrichedQuery(projectName);
  const limitChange = useProjectQuotaLimitChange(projectName);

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
