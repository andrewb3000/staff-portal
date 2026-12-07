import type { Route } from './+types/index';
import { BadgeState } from '@/components/badge';
import { DateTime } from '@/components/date';
import { DialogConfirm, DialogForm } from '@/components/dialog';
import { FraudDecisionBadge, FraudScore, useFraudViews } from '@/features/fraud';
import { ListPage, ListTable, ListColumnHeader } from '@/features/milo';
import { useContactAllListQuery, useSearchUsersQuery } from '@/resources/request/client';
import {
  useCreateFraudEvaluationMutation,
  useDeleteFraudEvaluationMutation,
  useFraudEvaluationListQuery,
  useFraudPolicyListQuery,
} from '@/resources/request/client';
import { ACTION_ICONS } from '@/utils/config/icons.config';
import { fraudRoutes } from '@/utils/config/routes.config';
import { metaObject, startCase } from '@/utils/helpers';
import { createColumnHelper } from '@/utils/table';
import { Button } from '@datum-cloud/datum-ui/button';
import { ActionItem, DataTable } from '@datum-cloud/datum-ui/data-table';
import { Form } from '@datum-cloud/datum-ui/form';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Text } from '@datum-cloud/datum-ui/typography';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { ComMiloapisFraudV1Alpha1FraudEvaluation } from '@openapi/fraud.miloapis.com/v1alpha1';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { z } from 'zod';

type FraudEvaluation = ComMiloapisFraudV1Alpha1FraudEvaluation;

export const handle = {
  breadcrumb: () => <Trans>Evaluations</Trans>,
};

export const meta: Route.MetaFunction = () => {
  return metaObject(t`Fraud Evaluations`);
};

const newEvalSchema = z.object({
  user: z.string().min(1, 'User is required'),
});

const columnHelper = createColumnHelper<FraudEvaluation>();

export default function Page() {
  const tableQuery = useFraudEvaluationListQuery();
  const policyQuery = useFraudPolicyListQuery();
  const views = useFraudViews();
  const [showNewEval, setShowNewEval] = useState(false);
  const [selectedEval, setSelectedEval] = useState<FraudEvaluation | null>(null);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const createEvaluationMutation = useCreateFraudEvaluationMutation();
  const deleteEvaluationMutation = useDeleteFraudEvaluationMutation();

  const contactsQuery = useContactAllListQuery();

  const contactsByUser = useMemo(() => {
    const map = new Map<string, { email?: string; name?: string }>();
    for (const contact of contactsQuery.data?.items ?? []) {
      const userId = contact.spec?.subject?.name;
      if (!userId) continue;
      const name =
        `${contact.spec?.givenName ?? ''} ${contact.spec?.familyName ?? ''}`.trim() || undefined;
      map.set(userId, { email: contact.spec?.email, name });
    }
    return map;
  }, [contactsQuery.data]);

  // Keep a ref so the searchFn closure always reads the latest contacts
  const contactsByUserRef = useRef(contactsByUser);
  useEffect(() => {
    contactsByUserRef.current = contactsByUser;
  }, [contactsByUser]);

  const { data: searchResults, isLoading: usersLoading } = useSearchUsersQuery(userSearchQuery, 2);

  const userOptions = useMemo(() => {
    if (!searchResults) return [];
    return searchResults.map((user) => {
      const userId = user.metadata?.name ?? '';
      const contact = contactsByUser.get(userId);
      const label =
        `${user.spec?.givenName ?? ''} ${user.spec?.familyName ?? ''}`.trim() ||
        contact?.name ||
        userId;
      const description = user.spec?.email ?? contact?.email ?? userId;
      return { value: userId, label, description };
    });
  }, [searchResults, contactsByUser]);

  const setUserSearch = useCallback((query: string) => {
    setUserSearchQuery(query);
  }, []);

  const policyLoaded = !policyQuery.isLoading;
  const policyName = policyQuery.data?.items?.[0]?.metadata?.name;

  const actions: ActionItem<FraudEvaluation>[] = [
    {
      label: t`Delete`,
      icon: <ACTION_ICONS.delete className="size-4" />,
      variant: 'destructive' as const,
      onClick: (row) => setSelectedEval(row),
    },
  ];

  const columns = [
    columnHelper.accessor('spec.userRef.name', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`User`} />,
      cell: ({ row }) => {
        const name = row.original.metadata?.name ?? '';
        const userId = row.original.spec?.userRef?.name ?? '';
        const contact = contactsByUser.get(userId);
        return (
          <Link to={fraudRoutes.evaluations.detail(name)}>
            {contact?.name || contact?.email || userId}
          </Link>
        );
      },
    }),
    columnHelper.display({
      id: 'email',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Email`} />,
      cell: ({ row }) => {
        const userId = row.original.spec?.userRef?.name;
        const email = userId ? contactsByUser.get(userId)?.email : undefined;
        if (!email)
          return (
            <Text size="sm" textColor="muted">
              -
            </Text>
          );
        return <Text size="sm">{email}</Text>;
      },
    }),
    columnHelper.accessor('status.phase', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`Phase`} />,
      cell: ({ getValue }) => <BadgeState state={getValue() ?? 'Pending'} />,
    }),
    columnHelper.accessor('status.compositeScore', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`Score`} />,
      cell: ({ getValue, row }) => (
        <FraudScore score={getValue()} decision={row.original.status?.decision} />
      ),
    }),
    columnHelper.accessor('status.decision', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`Decision`} />,
      cell: ({ getValue }) => <FraudDecisionBadge decision={getValue()} />,
    }),
    columnHelper.accessor('status.enforcementAction', {
      header: ({ column }) => <ListColumnHeader column={column} title={t`Enforcement`} />,
      cell: ({ getValue }) => {
        const action = getValue();
        if (!action)
          return (
            <Text size="sm" textColor="muted">
              None
            </Text>
          );
        return (
          <BadgeState
            state={action === 'OBSERVED' ? 'info' : 'active'}
            message={startCase(action)}
          />
        );
      },
    }),
    columnHelper.accessor('status.lastEvaluationTime', {
      id: 'lastEvaluationTime',
      header: ({ column }) => <ListColumnHeader column={column} title={t`Evaluated`} />,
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
      <DialogForm
        open={showNewEval}
        onOpenChange={setShowNewEval}
        title={t`New Fraud Evaluation`}
        description={t`Select a user to run a fraud evaluation against the current policy.`}
        submitText={t`Run Evaluation`}
        cancelText={t`Cancel`}
        schema={newEvalSchema}
        defaultValues={{ user: '' }}
        onSubmit={async (data) => {
          await createEvaluationMutation.mutateAsync({
            apiVersion: 'fraud.miloapis.com/v1alpha1',
            kind: 'FraudEvaluation',
            metadata: {
              generateName: 'eval-',
            },
            spec: {
              userRef: { name: data.user },
              policyRef: { name: policyName ?? '' },
            },
          });
          toast.success(t`Fraud evaluation started`);
        }}>
        <Form.Field name="user">
          <Form.Autosearch
            modal
            options={userOptions}
            onSearch={setUserSearch}
            loading={usersLoading}
            placeholder={t`Search by name or email...`}
            searchDebounceMs={500}
          />
        </Form.Field>
      </DialogForm>

      <DialogConfirm
        open={!!selectedEval}
        onOpenChange={() => setSelectedEval(null)}
        title={t`Delete Evaluation`}
        description={t`Are you sure you want to delete this fraud evaluation? This action cannot be undone.`}
        confirmText={t`Delete`}
        cancelText={t`Cancel`}
        variant="destructive"
        onConfirm={async () => {
          await deleteEvaluationMutation.mutateAsync(selectedEval?.metadata?.name ?? '');
          setSelectedEval(null);
          toast.success(t`Evaluation deleted successfully`);
        }}
      />

      <ListPage>
        <ListTable
          layout="flush"
          views={views}
          actions={
            <Button
              size="xs"
              theme="outline"
              icon={<ACTION_ICONS.add size={14} />}
              disabled={policyLoaded && !policyName}
              onClick={() => setShowNewEval(true)}>
              <Trans>New Evaluation</Trans>
            </Button>
          }
          loading={tableQuery.isLoading}
          error={tableQuery.error}
          data={tableQuery.data?.items ?? []}
          columns={columns}
          pageSize={50}
          getRowId={(row) => row.metadata?.name ?? ''}
          defaultSort={[{ id: 'lastEvaluationTime', desc: true }]}
          searchPlaceholder={t`Search by email, name, or ID...`}
          emptyMessage={t`No fraud evaluations found.`}
          filterFields={[
            { id: 'user', label: t`User`, type: 'text', accessor: 'spec.userRef.name' },
            {
              id: 'email',
              label: t`Email`,
              type: 'text',
              accessor: (row) =>
                contactsByUserRef.current.get(row.spec?.userRef?.name ?? '')?.email ?? '',
            },
            {
              id: 'phase',
              label: t`Phase`,
              type: 'enum',
              accessor: 'status.phase',
              options: [
                { value: 'Completed', label: t`Completed` },
                { value: 'Running', label: t`Running` },
                { value: 'Pending', label: t`Pending` },
                { value: 'Error', label: t`Error` },
              ],
            },
            { id: 'score', label: t`Score`, type: 'number', accessor: 'status.compositeScore' },
            {
              id: 'decision',
              label: t`Decision`,
              type: 'enum',
              accessor: 'status.decision',
              options: [
                { value: 'ACCEPTED', label: t`Accepted` },
                { value: 'REVIEW', label: t`Review` },
                { value: 'DEACTIVATE', label: t`Deactivate` },
              ],
            },
            {
              id: 'enforcement',
              label: t`Enforcement`,
              type: 'enum',
              accessor: 'status.enforcementAction',
              options: [
                { value: 'OBSERVED', label: t`Observed` },
                { value: 'ENFORCED', label: t`Enforced` },
              ],
            },
            {
              id: 'evaluated',
              label: t`Evaluated`,
              type: 'date',
              accessor: 'status.lastEvaluationTime',
            },
          ]}
          searchFn={(row, search) => {
            const q = search.trim().toLowerCase();
            if (!q) return true;
            const userId = (row.spec?.userRef?.name ?? '').toLowerCase();
            const name = (row.metadata?.name ?? '').toLowerCase();
            const decision = (row.status?.decision ?? '').toLowerCase();
            const contact = userId
              ? contactsByUserRef.current.get(row.spec?.userRef?.name ?? '')
              : undefined;
            const email = (contact?.email ?? '').toLowerCase();
            const contactName = (contact?.name ?? '').toLowerCase();
            return (
              userId.includes(q) ||
              name.includes(q) ||
              decision.includes(q) ||
              email.includes(q) ||
              contactName.includes(q)
            );
          }}
        />
      </ListPage>
    </>
  );
}
