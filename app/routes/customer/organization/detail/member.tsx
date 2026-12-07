import { getOrganizationDetailMetadata, useOrganizationDetailData } from '../shared';
import type { Route } from './+types/member';
import { BadgeState } from '@/components/badge';
import { DateTime } from '@/components/date';
import { DialogConfirm } from '@/components/dialog';
import { DisplayName, DisplayText } from '@/components/display';
import { ListColumnHeader, ListTable } from '@/features/milo';
import type { GqlOrgMember } from '@/resources/gql/organization.gql';
import {
  useOrgInvitationDeleteMutation,
  useOrgInvitationResendMutation,
  useOrgMemberListQuery,
} from '@/resources/request/client';
import { STATUS_ICONS } from '@/utils/config/icons.config';
import { userRoutes } from '@/utils/config/routes.config';
import { metaObject } from '@/utils/helpers';
import { createColumnHelper } from '@/utils/table';
import { ActionItem, DataTable } from '@datum-cloud/datum-ui/data-table';
import { toast } from '@datum-cloud/datum-ui/toast';
import { t as tCore } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { differenceInMinutes } from 'date-fns';
import { MailIcon } from 'lucide-react';
import { useState } from 'react';

export const handle = {
  breadcrumb: () => <Trans>Members</Trans>,
};

export const meta: Route.MetaFunction = ({ matches }) => {
  const { organizationName } = getOrganizationDetailMetadata(matches);
  return metaObject(`Members - ${organizationName}`);
};

const columnHelper = createColumnHelper<GqlOrgMember>();

interface InvitationAction {
  readonly action: 'resend' | 'cancel';
  readonly member: GqlOrgMember;
}

export default function Page() {
  const { t } = useLingui();
  const data = useOrganizationDetailData();
  const orgName = data.metadata?.name ?? '';
  // Both remove the invitation the person holds, so each asks first.
  const [invitation, setInvitation] = useState<InvitationAction | null>(null);
  const resendInvitationMutation = useOrgInvitationResendMutation();
  const deleteInvitationMutation = useOrgInvitationDeleteMutation();

  const tableQuery = useOrgMemberListQuery(orgName);

  const actions: ActionItem<GqlOrgMember>[] = [
    {
      label: t`Resend`,
      icon: <MailIcon className="size-4" />,
      hidden: (row) => row.invitationState !== 'Pending',
      onClick: (row) => {
        if (row.createdAt) {
          const minutesSinceCreation = differenceInMinutes(new Date(), new Date(row.createdAt));
          if (minutesSinceCreation < 10) {
            const remainingMinutes = 10 - minutesSinceCreation;
            toast.error(
              t`Please wait ${remainingMinutes} more minute${remainingMinutes !== 1 ? 's' : ''} before resending this invitation`
            );
            return;
          }
        }
        setInvitation({ action: 'resend', member: row });
      },
    },
    {
      label: t`Cancel`,
      icon: <STATUS_ICONS.error className="size-4" />,
      variant: 'destructive' as const,
      hidden: (row) => row.invitationState !== 'Pending',
      onClick: (row) => setInvitation({ action: 'cancel', member: row }),
    },
  ];

  // Errors stay with DialogConfirm: it keeps the dialog open and toasts what
  // the API client didn't.
  const confirmInvitation = async () => {
    if (!invitation) return;
    const { action, member } = invitation;
    if (action === 'resend') {
      await resendInvitationMutation.mutateAsync({ orgName, name: member.name });
      toast.success(t`Invitation resend successfully`);
    } else {
      await deleteInvitationMutation.mutateAsync({ orgName, name: member.name });
      toast.success(t`Invitation cancelled successfully`);
    }
    setInvitation(null);
  };

  const columns = [
    columnHelper.accessor('givenName', {
      header: ({ column }) => <ListColumnHeader column={column} title={tCore`Name`} />,
      cell: ({ row }) => {
        const displayName =
          `${row.original.givenName} ${row.original.familyName}`.trim() ||
          row.original.email ||
          row.original.name;
        const userName = row.original.userName;
        return (
          <DisplayName
            displayName={displayName}
            to={userName ? userRoutes.detail(userName) : undefined}
          />
        );
      },
    }),
    columnHelper.accessor('email', {
      header: ({ column }) => <ListColumnHeader column={column} title={tCore`Email`} />,
      cell: ({ getValue }) => <DisplayText value={getValue() ?? ''} />,
    }),
    columnHelper.accessor('invitationState', {
      header: () => '',
      cell: ({ getValue }) => <BadgeState state={getValue() ?? ''} />,
      enableSorting: false,
    }),
    columnHelper.accessor('expiresAt', {
      header: ({ column }) => <ListColumnHeader column={column} title={tCore`Expires`} />,
      cell: ({ row }) => {
        const { expiresAt, invitationState } = row.original;
        if (!expiresAt || invitationState !== 'Pending') return '—';
        if (new Date(expiresAt) < new Date()) {
          return (
            <span className="text-destructive">
              <Trans>
                Expired <DateTime date={expiresAt} variant="relative" addSuffix />
              </Trans>
            </span>
          );
        }
        return <DateTime date={expiresAt} variant="relative" addSuffix />;
      },
    }),
    columnHelper.accessor('roles', {
      header: ({ column }) => <ListColumnHeader column={column} title={tCore`Role`} />,
      cell: ({ getValue }) => <BadgeState state={getValue()?.[0] ?? ''} />,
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

  const members = tableQuery.data ?? [];

  return (
    <>
      <InvitationDialog
        invitation={invitation}
        orgName={orgName}
        onClose={() => setInvitation(null)}
        onConfirm={confirmInvitation}
      />
      <ListTable
        loading={tableQuery.isLoading}
        error={tableQuery.error}
        data={members}
        columns={columns}
        pageSize={50}
        getRowId={(row) => row.name}
        defaultSort={[]}
        searchPlaceholder={tCore`Search members...`}
        emptyMessage={tCore`No members found.`}
        filterLayout="inline"
        inset="tab"
        filters={[
          {
            column: 'invitationState',
            label: tCore`Invitation`,
            options: [
              { value: 'Pending', label: <BadgeState state="Pending" /> },
              { value: 'Accepted', label: <BadgeState state="Accepted" /> },
            ],
          },
          {
            column: 'roles',
            label: tCore`Role`,
            options: [
              { value: 'admin', label: tCore`Admin` },
              { value: 'member', label: tCore`Member` },
            ],
          },
        ]}
        filterFns={{
          // `roles` is an array; a row matches if it holds any selected role.
          roles: (cellValue, filterValue) => {
            const roles = cellValue as string[] | undefined;
            const selected = filterValue as string[] | undefined;
            if (!selected?.length) return true;
            return roles?.some((r) => selected.includes(r)) ?? false;
          },
        }}
        searchFn={(row, search) => {
          const q = search.trim().toLowerCase();
          if (!q) return true;
          return [
            row.name,
            row.givenName,
            row.familyName,
            row.email,
            `${row.givenName || ''} ${row.familyName || ''}`.trim(),
          ]
            .map((s) => (s ?? '').toLowerCase())
            .some((s) => s.includes(q));
        }}
      />
    </>
  );
}

interface InvitationDialogProps {
  readonly invitation: InvitationAction | null;
  readonly orgName: string;
  readonly onClose: () => void;
  readonly onConfirm: () => Promise<void>;
}

function InvitationDialog({ invitation, orgName, onClose, onConfirm }: InvitationDialogProps) {
  const { t } = useLingui();
  const email = invitation?.member.email ?? '';
  const resend = invitation?.action === 'resend';

  return (
    <DialogConfirm
      open={!!invitation}
      onOpenChange={onClose}
      title={resend ? t`Resend invitation` : t`Cancel invitation`}
      description={
        resend
          ? t`${email} gets a new invitation email, and the link in the one they have stops working.`
          : t`${email} can no longer join ${orgName} with the invitation they have.`
      }
      confirmText={resend ? t`Resend` : t`Cancel invitation`}
      cancelText={resend ? t`Cancel` : t`Keep invitation`}
      variant={resend ? 'default' : 'destructive'}
      onConfirm={onConfirm}
    />
  );
}
