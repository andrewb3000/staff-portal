import { contactPageHref } from '../lib/contact-routing';
import { isPlatformUser } from '../lib/contact-user-link';
import { ContactTypeBadge } from './contact-type-badge';
import { BadgeState } from '@/components/badge';
import { DateTime } from '@/components/date';
import { DialogConfirm } from '@/components/dialog';
import { DisplayName } from '@/components/display';
import { ListTable, ListColumnHeader } from '@/features/milo';
import { contactDeleteMutation } from '@/resources/request/client';
import { ACTION_ICONS } from '@/utils/config/icons.config';
import { createColumnHelper } from '@/utils/table';
import { ActionItem, DataTable } from '@datum-cloud/datum-ui/data-table';
import { toast } from '@datum-cloud/datum-ui/toast';
import { t } from '@lingui/core/macro';
import {
  type ComMiloapisNotificationV1Alpha1Contact,
  type ComMiloapisNotificationV1Alpha1ContactList,
} from '@openapi/notification.miloapis.com/v1alpha1';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';

const columnHelper = createColumnHelper<ComMiloapisNotificationV1Alpha1Contact>();

/** The Type column's value and filter key: a contact linked to a User is a platform user. */
const contactType = (row: ComMiloapisNotificationV1Alpha1Contact): 'platform-user' | 'prospect' =>
  isPlatformUser(row) ? 'platform-user' : 'prospect';

export interface ContactListProps {
  queryKeyPrefix: string | string[];
  fetchFn: () => Promise<ComMiloapisNotificationV1Alpha1ContactList>;
  searchPlaceholder?: string;
  /** Primary CTA shown in the table's action bar (e.g. "Add"). */
  actions?: ReactNode;
  /** Forwarded to `ListTable`: `flush` for the main Contacts page, `card` (default) in detail tabs. */
  layout?: 'card' | 'flush';
}

function listQueryKey(prefix: string | string[]) {
  return Array.isArray(prefix) ? [...prefix, 'list'] : [prefix, 'list'];
}

export function ContactList({
  queryKeyPrefix,
  fetchFn,
  searchPlaceholder = undefined,
  actions: headerActions,
  layout,
}: ContactListProps) {
  const navigate = useNavigate();
  const [selectedContact, setSelectedContact] =
    useState<ComMiloapisNotificationV1Alpha1Contact | null>(null);

  const queryKey = useMemo(() => listQueryKey(queryKeyPrefix), [queryKeyPrefix]);
  const tableQuery = useQuery({
    queryKey,
    queryFn: fetchFn,
  });

  const actions: ActionItem<ComMiloapisNotificationV1Alpha1Contact>[] = [
    {
      label: t`Edit`,
      icon: <ACTION_ICONS.edit className="size-4" />,
      onClick: (row) => {
        navigate(contactPageHref(row));
      },
    },
    {
      label: t`Delete`,
      icon: <ACTION_ICONS.delete className="size-4" />,
      variant: 'destructive' as const,
      onClick: (row) => setSelectedContact(row),
    },
  ];

  const columns = [
    columnHelper.accessor(
      (row) =>
        [row.spec?.givenName, row.spec?.familyName].filter(Boolean).join(' ') ||
        row.metadata?.name ||
        '',
      {
        id: 'name',
        header: ({ column }) => <ListColumnHeader column={column} title={t`Name`} />,
        // Platform users open on the user page; prospects on the contact page.
        cell: ({ getValue, row }) => (
          <DisplayName displayName={getValue()} to={contactPageHref(row.original)} />
        ),
      }
    ),
    columnHelper.accessor('spec.email', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`Email`} />,
      cell: ({ getValue }) => getValue(),
    }),
    columnHelper.accessor(contactType, {
      id: 'type',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Type`} />,
      meta: { cellClassName: 'w-px whitespace-nowrap' },
      cell: ({ row }) => <ContactTypeBadge contact={row.original} />,
    }),
    columnHelper.accessor('status', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`Status`} />,
      // Shrink to the badge rather than taking a share of spare width.
      meta: { cellClassName: 'w-px whitespace-nowrap' },
      cell: ({ getValue }) => {
        // First condition True ⇒ active, with its message as the tooltip.
        const condition = getValue()?.conditions?.[0];
        return (
          <BadgeState
            state={condition?.status === 'True' ? 'active' : 'pending'}
            tooltip={condition?.message || undefined}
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
      header: () => null,
      // w-px shrinks the column to its button instead of a share of spare width.
      meta: { cellClassName: 'w-px px-2' },
      cell: ({ row }) => (
        <div className="flex w-full justify-center">
          <DataTable.RowActions row={row} actions={actions} />
        </div>
      ),
    }),
  ];

  return (
    <>
      <DialogConfirm
        open={!!selectedContact}
        onOpenChange={() => setSelectedContact(null)}
        title={t`Delete Contact`}
        description={t`Are you sure you want to delete contact "${selectedContact?.metadata?.name ?? ''}"? This action cannot be undone.`}
        confirmText={t`Delete`}
        cancelText={t`Cancel`}
        variant="destructive"
        onConfirm={async () => {
          if (!selectedContact?.metadata) return;
          await contactDeleteMutation(selectedContact.metadata);
          await new Promise((resolve) => setTimeout(() => resolve(tableQuery.refetch()), 1000));
          setSelectedContact(null);
          toast.success(t`Contact deleted successfully`);
        }}
      />

      <ListTable
        loading={tableQuery.isLoading}
        error={tableQuery.error}
        data={tableQuery.data?.items ?? []}
        columns={columns}
        pageSize={20}
        layout={layout}
        getRowId={(row) => `${row.metadata?.namespace ?? ''}/${row.metadata?.name ?? ''}`}
        defaultSort={[{ id: 'metadata.creationTimestamp', desc: true }]}
        actions={headerActions}
        searchPlaceholder={searchPlaceholder ?? t`Search contacts...`}
        emptyMessage={t`No contacts found.`}
        filterFields={[
          {
            id: 'name',
            label: t`Name`,
            type: 'text',
            accessor: (row) =>
              [row.spec?.givenName, row.spec?.familyName].filter(Boolean).join(' ') ||
              row.metadata?.name ||
              '',
          },
          { id: 'email', label: t`Email`, type: 'text', accessor: 'spec.email' },
          {
            id: 'type',
            label: t`Type`,
            type: 'enum',
            accessor: contactType,
            options: [
              {
                value: 'platform-user',
                label: <ContactTypeBadge type="platform-user" />,
              },
              { value: 'prospect', label: <ContactTypeBadge type="prospect" /> },
            ],
          },
          {
            id: 'status',
            label: t`Status`,
            type: 'enum',
            // Same reading as the Status column: first condition True ⇒ Active.
            accessor: (row) =>
              row.status?.conditions?.[0]?.status === 'True' ? 'Active' : 'Pending',
            options: [
              { value: 'Active', label: <BadgeState state="active" /> },
              { value: 'Pending', label: <BadgeState state="pending" /> },
            ],
          },
          {
            id: 'created',
            label: t`Created`,
            type: 'date',
            accessor: 'metadata.creationTimestamp',
          },
        ]}
        searchFn={(row, search) => {
          const q = search.trim().toLowerCase();
          if (!q) return true;
          const name = (row.metadata?.name ?? '').toLowerCase();
          const given = (row.spec?.givenName ?? '').toLowerCase();
          const family = (row.spec?.familyName ?? '').toLowerCase();
          const email = (row.spec?.email ?? '').toLowerCase();
          const full = `${row.spec?.givenName || ''} ${row.spec?.familyName || ''}`
            .trim()
            .toLowerCase();
          return (
            name.includes(q) ||
            given.includes(q) ||
            family.includes(q) ||
            email.includes(q) ||
            full.includes(q)
          );
        }}
      />
    </>
  );
}
