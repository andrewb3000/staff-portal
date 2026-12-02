import { getOrganizationDetailMetadata, useOrganizationDetailData } from '../../shared';
import type { Route } from './+types/grant';
import AppActionBar from '@/components/app-actiobar';
import { CreateGrantDialog, grantableResources, QuotaGrantList } from '@/features/quota';
import {
  useOrgQuotaGrantCreateMutation,
  useOrgQuotaGrantDeleteMutation,
  useOrgQuotaGrantListQuery,
  useResourceRegistrationListQuery,
  useOrgQuotaGrantsEnrichedQuery,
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
  const { organizationName } = getOrganizationDetailMetadata(matches);
  return metaObject(`Grants - ${organizationName}`);
};

export default function Page() {
  const data = useOrganizationDetailData();
  const orgName = data.metadata?.name ?? '';
  const [createOpen, setCreateOpen] = useState(false);
  const tableQuery = useOrgQuotaGrantsEnrichedQuery(orgName);
  const grantsQuery = useOrgQuotaGrantListQuery(orgName);
  const deleteMutation = useOrgQuotaGrantDeleteMutation();
  const createMutation = useOrgQuotaGrantCreateMutation();
  const registrationsQuery = useResourceRegistrationListQuery();
  const resources = useMemo(
    () => grantableResources(registrationsQuery.data?.items ?? [], 'Organization'),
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
        consumerName={orgName}
        createGrantFn={(payload) => createMutation.mutateAsync({ orgName, payload })}
      />
      <QuotaGrantList
        data={tableQuery.data?.items ?? []}
        loading={tableQuery.isLoading}
        deleteGrantFn={(name, namespace) =>
          deleteMutation.mutateAsync({ orgName, name, namespace })
        }
        resourceGrants={grantsQuery.data?.items}
      />
    </>
  );
}
