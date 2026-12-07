import AppActionBar from '@/components/app-actiobar';
import { BadgeCondition, BadgeState } from '@/components/badge';
import { DateTime } from '@/components/date';
import { DialogConfirm, DialogForm } from '@/components/dialog';
import { DisplayName } from '@/components/display';
import { ListColumnHeader, ListTable } from '@/features/milo';
import { useContactGroupSearch } from '@/hooks';
import {
  useCreateContactGroupMembershipMutation,
  useDeleteContactGroupMembershipMutation,
  useContactGroupMembershipListQuery,
} from '@/resources/request/client';
import type { ContactMembershipWithContactGroup } from '@/resources/schemas';
import { ACTION_ICONS } from '@/utils/config/icons.config';
import { contactGroupRoutes } from '@/utils/config/routes.config';
import { createColumnHelper } from '@/utils/table';
import { Button } from '@datum-cloud/datum-ui/button';
import { ActionItem, DataTable } from '@datum-cloud/datum-ui/data-table';
import { Form } from '@datum-cloud/datum-ui/form';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Trans, useLingui } from '@lingui/react/macro';
import type { ComMiloapisNotificationV1Alpha1Contact } from '@openapi/notification.miloapis.com/v1alpha1';
import { useMemo, useState } from 'react';
import z from 'zod';

const columnHelper = createColumnHelper<ContactMembershipWithContactGroup>();

type Props = {
  /** The contact whose group memberships are listed and changed. */
  contact?: ComMiloapisNotificationV1Alpha1Contact;
};

/**
 * A contact's group memberships as a table, with add and remove. The contact
 * page's Contact groups tab and the user page's (through the user's linked
 * contact) both render it.
 */
export function ContactGroupsTable({ contact }: Props) {
  const { t } = useLingui();
  const contactName = contact?.metadata?.name ?? '';

  const tableQuery = useContactGroupMembershipListQuery(contactName);

  const items = useMemo(() => tableQuery.data?.items ?? [], [tableQuery.data?.items]);
  const [selectedGroup, setSelectedGroup] = useState<ContactMembershipWithContactGroup | null>(
    null
  );
  const [isAddGroup, setIsAddGroup] = useState(false);
  const createMembershipMutation = useCreateContactGroupMembershipMutation();
  const deleteMembershipMutation = useDeleteContactGroupMembershipMutation();
  const {
    options: contactGroupOptions,
    isLoading: contactGroupsLoading,
    setSearch: setContactGroupSearch,
  } = useContactGroupSearch();

  const contactGroupFilteredOptions = useMemo(() => {
    return contactGroupOptions.filter((option) => {
      return !items.some((item) => {
        const name = [
          item.contactGroup?.metadata?.name ?? '',
          item.contactGroup?.metadata?.namespace ?? 'default',
        ].join('|');
        return name === option.value;
      });
    });
  }, [contactGroupOptions, items]);

  const actions: ActionItem<ContactMembershipWithContactGroup>[] = [
    {
      label: t`Delete`,
      icon: <ACTION_ICONS.delete className="size-4" />,
      variant: 'destructive' as const,
      onClick: (row) => setSelectedGroup(row),
    },
  ];

  const columns = [
    columnHelper.accessor(
      (row) => row.contactGroup?.spec?.displayName ?? row.contactGroup?.metadata?.name ?? '',
      {
        id: 'name',
        header: ({ column }) => <ListColumnHeader column={column} title={t`Name`} />,
        cell: ({ row }) => {
          const cg = row.original.contactGroup;
          const n = cg?.metadata?.name ?? '';
          const d = cg?.spec?.displayName ?? '';
          return <DisplayName displayName={d} name={n} to={contactGroupRoutes.detail(n)} />;
        },
      }
    ),
    columnHelper.accessor((row) => row.contactGroup?.spec?.visibility ?? '', {
      id: 'visibility',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Visibility`} />,
      cell: ({ row }) => <BadgeState state={row.original.contactGroup?.spec?.visibility ?? ''} />,
    }),
    columnHelper.accessor((row) => row.contactGroup?.status ?? null, {
      id: 'status',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Status`} />,
      cell: ({ row }) => (
        <BadgeCondition
          status={row.original.contactGroup?.status ?? null}
          multiple={false}
          showMessage
          className="text-xs"
        />
      ),
    }),
    columnHelper.accessor('metadata.creationTimestamp', {
      id: 'metadata.creationTimestamp',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Joined`} />,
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

  const addGroupSchema = z.object({ name: z.string().nonempty(t`Contact group is required`) });

  const handleAddGroup = async (formData: z.infer<typeof addGroupSchema>) => {
    const [name, namespace] = formData.name.split('|');
    await createMembershipMutation.mutateAsync({
      namespace: 'default',
      payload: {
        contactGroupRef: { name, namespace },
        contactRef: {
          name: contact?.metadata?.name ?? '',
          namespace: contact?.metadata?.namespace ?? 'default',
        },
      },
    });
    toast.success(t`Contact group added successfully`);
  };

  return (
    <>
      <AppActionBar>
        <Button
          type="primary"
          icon={<ACTION_ICONS.add size={16} />}
          onClick={() => setIsAddGroup(true)}>
          <Trans>Add</Trans>
        </Button>
      </AppActionBar>

      <DialogConfirm
        open={!!selectedGroup}
        onOpenChange={() => setSelectedGroup(null)}
        title={t`Remove from Contact Group`}
        description={t`Are you sure you want to remove this contact from the contact group "${selectedGroup?.contactGroup?.spec?.displayName ?? ''}"? This action cannot be undone.`}
        confirmText={t`Delete`}
        cancelText={t`Cancel`}
        variant="destructive"
        onConfirm={async () => {
          await deleteMembershipMutation.mutateAsync(selectedGroup?.metadata);
          setSelectedGroup(null);
          toast.success(t`Removed from contact group successfully`);
        }}
      />
      <DialogForm
        open={isAddGroup}
        onOpenChange={() => setIsAddGroup(false)}
        title={t`Add to Contact Group`}
        submitText={t`Add`}
        cancelText={t`Cancel`}
        onSubmit={handleAddGroup}
        schema={addGroupSchema}
        defaultValues={{ name: '' }}>
        <Form.Field name="name">
          <Form.Autocomplete
            modal
            placeholder={t`Select contact group...`}
            searchPlaceholder={t`Search contact groups...`}
            options={contactGroupFilteredOptions}
            loading={contactGroupsLoading}
            onSearchChange={(query) => setContactGroupSearch(query)}
          />
        </Form.Field>
      </DialogForm>
      <ListTable
        loading={tableQuery.isLoading}
        error={tableQuery.error}
        data={items}
        columns={columns}
        pageSize={50}
        getRowId={(row) => `${row.metadata?.namespace ?? ''}/${row.metadata?.name ?? ''}`}
        defaultSort={[{ id: 'metadata.creationTimestamp', desc: true }]}
        searchPlaceholder={t`Search contact groups...`}
        emptyMessage={t`No contact groups found.`}
        inset="tab"
        searchFn={(row, search) => {
          const q = search.trim().toLowerCase();
          if (!q) return true;
          const cg = row.contactGroup;
          return [
            cg?.metadata?.name,
            cg?.spec?.displayName,
            cg?.spec?.visibility,
            cg?.spec?.description,
          ]
            .map((s) => (s ?? '').toLowerCase())
            .some((s) => s.includes(q));
        }}
      />
    </>
  );
}
