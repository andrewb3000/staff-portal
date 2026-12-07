import { getGroupDetailMetadata, useGroupDetailData } from '../shared';
import type { Route } from './+types/member';
import AppActionBar from '@/components/app-actiobar';
import { DateTime } from '@/components/date';
import { DialogConfirm, DialogForm } from '@/components/dialog';
import { DisplayName } from '@/components/display';
import { ListColumnHeader, ListTable } from '@/features/milo';
import { useUserSearchService } from '@/hooks';
import {
  useCreateGroupMembershipMutation,
  useDeleteGroupMembershipMutation,
  useGroupMemberUsersQuery,
  useGroupMembershipListQuery,
} from '@/resources/request/client';
import { ACTION_ICONS } from '@/utils/config/icons.config';
import { userRoutes } from '@/utils/config/routes.config';
import { metaObject } from '@/utils/helpers';
import { createColumnHelper } from '@/utils/table';
import { Button } from '@datum-cloud/datum-ui/button';
import { ActionItem, DataTable } from '@datum-cloud/datum-ui/data-table';
import { Form } from '@datum-cloud/datum-ui/form';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Trans, useLingui } from '@lingui/react/macro';
import { ComMiloapisIamV1Alpha1GroupMembership } from '@openapi/iam.miloapis.com/v1alpha1';
import { useEffect, useMemo, useRef, useState } from 'react';
import z from 'zod';

export const meta: Route.MetaFunction = ({ matches }) => {
  const { groupName } = getGroupDetailMetadata(matches);
  return metaObject(`Members - ${groupName}`);
};

export const handle = {
  breadcrumb: () => <Trans>Members</Trans>,
};

const columnHelper = createColumnHelper<ComMiloapisIamV1Alpha1GroupMembership>();

export default function Page() {
  const { t } = useLingui();
  const group = useGroupDetailData();
  const groupName = group.metadata?.name ?? '';
  const namespace = group.metadata?.namespace ?? '';
  const tableQuery = useGroupMembershipListQuery(namespace, groupName);
  // Look up exactly this group's members, not "the first 500 users" (#849).
  const memberUserNames = useMemo(
    () =>
      (tableQuery.data?.items ?? [])
        .map((membership) => membership.spec?.userRef?.name ?? '')
        .filter(Boolean),
    [tableQuery.data]
  );
  const memberUsersQuery = useGroupMemberUsersQuery(memberUserNames);
  const createMembershipMutation = useCreateGroupMembershipMutation();
  const deleteMembershipMutation = useDeleteGroupMembershipMutation(namespace, groupName);

  const userMap = useMemo(() => {
    const map = new Map<string, { displayName: string; email: string }>();
    for (const user of memberUsersQuery.data ?? []) {
      const name = user.name ?? '';
      if (name) {
        map.set(name, {
          displayName: `${user.givenName ?? ''} ${user.familyName ?? ''}`.trim() || name,
          email: user.email ?? '',
        });
      }
    }
    return map;
  }, [memberUsersQuery.data]);

  const userMapRef = useRef(userMap);
  useEffect(() => {
    userMapRef.current = userMap;
  }, [userMap]);

  const [selectedGroupMembership, setSelectedGroupMembership] =
    useState<ComMiloapisIamV1Alpha1GroupMembership | null>(null);
  const [isAddMember, setIsAddMember] = useState(false);

  const {
    options: userOptions,
    isLoading: usersLoading,
    setSearch: setUserSearch,
  } = useUserSearchService();

  const actions: ActionItem<ComMiloapisIamV1Alpha1GroupMembership>[] = [
    {
      label: t`Delete`,
      icon: <ACTION_ICONS.delete className="size-4" />,
      variant: 'destructive' as const,
      onClick: (row) => setSelectedGroupMembership(row),
    },
  ];

  const columns = [
    columnHelper.accessor('metadata.name', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`Name`} />,
      cell: ({ row }) => {
        const userRefName = row.original.spec?.userRef?.name ?? '';
        const user = userMap.get(userRefName);
        // Until this member's name and email arrive, show where they'll go
        // rather than the raw ID. Members already looked up keep their names
        // while a new lookup runs (e.g. after adding someone).
        if (!user && memberUsersQuery.isFetching) {
          return (
            <div className="flex flex-col gap-1.5 py-0.5" aria-busy="true">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-44" />
            </div>
          );
        }
        const displayName = user?.displayName || userRefName;
        const email = user?.email ?? '';

        return (
          <DisplayName
            displayName={displayName}
            name={email || userRefName}
            to={userRoutes.detail(userRefName)}
          />
        );
      },
    }),
    columnHelper.accessor('metadata.creationTimestamp', {
      id: 'metadata.creationTimestamp',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Created`} />,
      cell: ({ getValue }) => <DateTime date={getValue()} />,
    }),
    columnHelper.display({
      id: 'actions',
      header: () => <div className="text-right" />,
      cell: ({ row }) => (
        <div className="flex w-full justify-end">
          <DataTable.RowActions row={row} actions={actions} />
        </div>
      ),
    }),
  ];

  const addMemberSchema = z.object({
    name: z.string().nonempty('User is required'),
  });

  return (
    <>
      <AppActionBar>
        <Button
          type="primary"
          icon={<ACTION_ICONS.add size={16} />}
          onClick={() => setIsAddMember(true)}>
          <Trans>Add</Trans>
        </Button>
      </AppActionBar>

      <DialogConfirm
        open={!!selectedGroupMembership}
        onOpenChange={() => setSelectedGroupMembership(null)}
        title={t`Delete Member`}
        description={t`Are you sure you want to delete member "${selectedGroupMembership?.metadata?.name ?? ''}"? This action cannot be undone.`}
        confirmText={t`Delete`}
        cancelText={t`Cancel`}
        variant="destructive"
        onConfirm={async () => {
          await deleteMembershipMutation.mutateAsync(selectedGroupMembership?.metadata);
          setSelectedGroupMembership(null);
          toast.success(t`Member deleted successfully`);
        }}
      />

      <DialogForm
        open={isAddMember}
        onOpenChange={() => setIsAddMember(false)}
        title={t`Add Member`}
        submitText={t`Add`}
        cancelText={t`Cancel`}
        onSubmit={async (formData) => {
          try {
            // The membership lives with the group, in the group's namespace.
            await createMembershipMutation.mutateAsync({
              namespace,
              payload: {
                groupRef: { name: groupName, namespace },
                userRef: { name: formData.name },
              },
            });
            toast.success(t`Member added successfully`);
          } catch (error) {
            throw error;
          }
        }}
        schema={addMemberSchema}
        defaultValues={{ name: '' }}>
        <Form.Field name="name">
          <Form.Autosearch
            modal
            options={userOptions}
            loading={usersLoading}
            onSearch={setUserSearch}
            searchDebounceMs={500}
            placeholder={t`Search by name or email...`}
          />
        </Form.Field>
      </DialogForm>

      <ListTable
        loading={tableQuery.isLoading}
        error={tableQuery.error}
        data={tableQuery.data?.items ?? []}
        columns={columns}
        pageSize={50}
        getRowId={(row) => `${row.metadata?.namespace ?? ''}/${row.metadata?.name ?? ''}`}
        defaultSort={[{ id: 'metadata.creationTimestamp', desc: true }]}
        searchPlaceholder={t`Search members...`}
        emptyMessage={t`No members in this group.`}
        inset="tab"
        searchFn={(row, search) => {
          const q = search.trim().toLowerCase();
          if (!q) return true;
          const userRefName = row.spec?.userRef?.name ?? '';
          const user = userMapRef.current.get(userRefName);
          const displayName = (user?.displayName ?? '').toLowerCase();
          const email = (user?.email ?? '').toLowerCase();
          return (
            displayName.includes(q) || email.includes(q) || userRefName.toLowerCase().includes(q)
          );
        }}
      />
    </>
  );
}
