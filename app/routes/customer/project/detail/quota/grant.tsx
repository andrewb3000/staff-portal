import { getProjectDetailMetadata, useProjectDetailData } from '../../shared';
import type { Route } from './+types/grant';
import AppActionBar from '@/components/app-actiobar';
import { CreateGrantDialog, grantableResources, QuotaGrantList } from '@/features/quota';
import {
  listProjectQuotaGrants,
  quotaQueryKeys,
  useProjectQuotaGrantCreateMutation,
  useProjectQuotaGrantDeleteMutation,
  useProjectQuotaGrantListQuery,
  useResourceRegistrationListQuery,
} from '@/resources/request/client';
import { ACTION_ICONS } from '@/utils/config/icons.config';
import { metaObject } from '@/utils/helpers';
import { Button } from '@datum-cloud/datum-ui/button';
import { Trans } from '@lingui/react/macro';
import { useMemo, useState } from 'react';

export const handle = {
  breadcrumb: () => <Trans>Grants</Trans>,
};

export const meta: Route.MetaFunction = ({ matches }) => {
  const { projectName } = getProjectDetailMetadata(matches);
  return metaObject(`Grants - ${projectName}`);
};

export default function Page() {
  const { project } = useProjectDetailData();
  const projectName = project?.metadata?.name ?? '';
  const [createOpen, setCreateOpen] = useState(false);
  const grantsQuery = useProjectQuotaGrantListQuery(projectName);
  const deleteMutation = useProjectQuotaGrantDeleteMutation();
  const createMutation = useProjectQuotaGrantCreateMutation();
  const registrationsQuery = useResourceRegistrationListQuery();
  const resources = useMemo(
    () => grantableResources(registrationsQuery.data?.items ?? [], 'Project'),
    [registrationsQuery.data]
  );

  return (
    <>
      <AppActionBar>
        <Button
          type="primary"
          icon={<ACTION_ICONS.add size={16} />}
          onClick={() => setCreateOpen(true)}>
          <Trans>Create Grant</Trans>
        </Button>
      </AppActionBar>
      <CreateGrantDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        resources={resources}
        loading={registrationsQuery.isLoading}
        loadError={registrationsQuery.isError}
        consumerName={projectName}
        createGrantFn={(payload) => createMutation.mutateAsync({ projectName, payload })}
      />
      <QuotaGrantList
        queryKeyPrefix={[...quotaQueryKeys.projects.grants.all(projectName), 'gql']}
        fetchFn={() => listProjectQuotaGrants(projectName)}
        deleteGrantFn={(name, namespace) =>
          deleteMutation.mutateAsync({ projectName, name, namespace })
        }
        resourceGrants={grantsQuery.data?.items}
      />
    </>
  );
}
