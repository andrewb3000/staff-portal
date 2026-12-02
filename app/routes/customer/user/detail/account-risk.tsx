import { getUserDetailMetadata, useUserDetailData } from '../shared';
import type { Route } from './+types/account-risk';
import AppActionBar from '@/components/app-actiobar';
import { BadgeState } from '@/components/badge';
import { ButtonCopy } from '@/components/button';
import { DangerZoneCard } from '@/components/danger-zone-card';
import { DateTime } from '@/components/date';
import { DescriptionList } from '@/components/description-list';
import {
  buildMaxmindRowGroups,
  extractMaxmindInsights,
  FraudDecisionBadge,
  FraudScore,
} from '@/features/fraud';
import { SectionCard } from '@/features/milo';
import {
  emailVerificationState,
  PLATFORM_ACCESS_STATES,
  PlatformAccessState,
  UserIdentityCard,
  UserRecoveryLinkDialog,
  UserRecoveryLinksDialog,
  useUserPlatformAccess,
} from '@/features/user';
import { useEnv } from '@/hooks';
import {
  identityQueryKeys,
  useFraudEvaluationListQuery,
  usePasskeyListQuery,
  usePlatformAccessQuery,
  userDeleteMutation,
  userQueryKeys,
} from '@/resources/request/client';
import { ACTION_ICONS, ENTITY_ICONS, STATUS_ICONS } from '@/utils/config/icons.config';
import { fraudRoutes, userRoutes } from '@/utils/config/routes.config';
import { metaObject } from '@/utils/helpers';
import { Button, LinkButton } from '@datum-cloud/datum-ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@datum-cloud/datum-ui/select';
import { Textarea } from '@datum-cloud/datum-ui/textarea';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Tooltip } from '@datum-cloud/datum-ui/tooltip';
import { Text } from '@datum-cloud/datum-ui/typography';
import { Trans, useLingui } from '@lingui/react/macro';
import { useQueryClient } from '@tanstack/react-query';
import { Globe, KeyRound, Mail, MapPin, Shield, UserIcon } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useRevalidator } from 'react-router';

function getSentryIssuesUrl(baseUrl: string | undefined, userId: string): string | null {
  if (!baseUrl) return null;
  const query = `is:unresolved user.username:${userId}`;
  const params = new URLSearchParams({
    query,
    referrer: 'issue-list',
    statsPeriod: '24h',
  });
  return `${baseUrl}/organizations/sentry/issues/?${params.toString()}`;
}

// Moving to these states requires an explanatory reason (written to spec.reason);
// Approved/Pending apply directly.
const STATES_REQUIRING_REASON: PlatformAccessState[] = ['Suspended', 'Rejected'];
const REASON_MIN_LENGTH = 5;

export const handle = {
  breadcrumb: () => <Trans>Account & Risk</Trans>,
};

export const meta: Route.MetaFunction = ({ matches }) => {
  const { userName } = getUserDetailMetadata(matches);
  return metaObject(`Account & Risk - ${userName}`);
};

export default function Page() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const { revalidate } = useRevalidator();
  const queryClient = useQueryClient();
  const { user: data } = useUserDetailData();
  const userId = data.metadata?.name ?? '';

  const [pendingState, setPendingState] = useState<PlatformAccessState | null>(null);
  const [reason, setReason] = useState('');
  const [isUpdatingAccess, setIsUpdatingAccess] = useState(false);
  const [recoveryDialogOpen, setRecoveryDialogOpen] = useState(false);
  const [recoveryLinksOpen, setRecoveryLinksOpen] = useState(false);

  // An unverified address cannot receive a link — the server rejects the create — so the
  // action is disabled rather than letting support discover that in an error. A state milo
  // has not synced yet is not a yes either: it stays disabled until the provider says so.
  const emailVerification = emailVerificationState(data);
  const emailVerified = emailVerification === 'Verified';
  const { data: passkeys } = usePasskeyListQuery(userId);

  const { data: platformAccess, isLoading: isPlatformAccessLoading } =
    usePlatformAccessQuery(userId);
  const currentState = platformAccess?.spec?.state as PlatformAccessState | undefined;

  const { setState } = useUserPlatformAccess();
  const env = useEnv();

  const {
    data: fraudEvalData,
    isLoading: isFraudLoading,
    isError: isFraudError,
  } = useFraudEvaluationListQuery(data.metadata?.name ? { search: data.metadata.name } : undefined);
  const latestEval = fraudEvalData?.items?.[0];
  const maxmindInsights = extractMaxmindInsights(latestEval);
  const maxmindGroups = buildMaxmindRowGroups(maxmindInsights);
  const sentryIssuesUrl = getSentryIssuesUrl(env?.SENTRY_UI_URL, data?.metadata?.name ?? '');

  const handleDeleteUser = async () => {
    await userDeleteMutation(data.metadata?.name ?? '');
    navigate(userRoutes.list());
    toast.success(t`User deleted successfully`);
  };

  const refreshRecoveryLinks = async () => {
    await queryClient.invalidateQueries({ queryKey: identityQueryKeys.recoveryEmails(userId) });
    revalidate();
  };

  const applyState = async (state: PlatformAccessState, reason?: string) => {
    setIsUpdatingAccess(true);
    try {
      await setState(data, state, reason, async () => {
        await queryClient.invalidateQueries({ queryKey: userQueryKeys.platformAccess(userId) });
        revalidate();
      });
    } finally {
      setIsUpdatingAccess(false);
    }
  };

  // Suspend/Reject capture a reason inline rather than in a modal: a Radix dialog
  // opened from the Select's onValueChange leaves `pointer-events: none` stuck on
  // <body> after it closes, freezing the dropdown until a refresh. The Select stays
  // bound to the server's `currentState`, so the pending choice is tracked here and
  // the dropdown reverts on its own if cancelled.
  const handleStateSelect = (value: string) => {
    const next = value as PlatformAccessState;
    if (next === currentState) return;

    if (STATES_REQUIRING_REASON.includes(next)) {
      setPendingState(next);
      setReason('');
      return;
    }

    void applyState(next);
  };

  const confirmPendingState = async () => {
    if (!pendingState || reason.trim().length < REASON_MIN_LENGTH) return;
    try {
      await applyState(pendingState, reason.trim());
      setPendingState(null);
      setReason('');
    } catch {
      // Keep the inline form open so the entered reason isn't lost on a failed request.
    }
  };

  const cancelPendingState = () => {
    setPendingState(null);
    setReason('');
  };

  return (
    <>
      <div className="m-4 flex flex-col gap-1">
        <AppActionBar>
          <>
            {sentryIssuesUrl && (
              <LinkButton
                href={sentryIssuesUrl}
                target="_blank"
                rel="noopener noreferrer"
                theme="outline"
                size="small"
                icon={<ACTION_ICONS.externalLink size={16} />}
                iconPosition="right">
                <Trans>View in Sentry</Trans>
              </LinkButton>
            )}
          </>
        </AppActionBar>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:[&>:last-child:nth-child(odd)]:col-span-2">
          <SectionCard
            title={
              <span className="flex items-center gap-2">
                <UserIcon className="h-4 w-4" />
                <Trans>User</Trans>
              </span>
            }>
            <DescriptionList
              labelWidth="40%"
              items={[
                {
                  label: <Trans>ID</Trans>,
                  value: (
                    <div className="flex items-center gap-2">
                      <Text>{data?.metadata?.name}</Text>
                      <ButtonCopy value={data?.metadata?.name ?? ''} />
                    </div>
                  ),
                },
                {
                  label: <Trans>Full Name</Trans>,
                  value: (
                    <Text>
                      {data?.spec?.givenName} {data?.spec?.familyName}
                    </Text>
                  ),
                },
                {
                  label: <Trans>Email</Trans>,
                  value: <Text>{data?.spec?.email}</Text>,
                },
                {
                  label: <Trans>Access State</Trans>,
                  value: <BadgeState state={currentState ?? 'Unknown'} />,
                },
                {
                  label: <Trans>Created</Trans>,
                  value: (
                    <Text>
                      <DateTime date={data?.metadata?.creationTimestamp} variant="both" />
                    </Text>
                  ),
                },
              ]}
            />
          </SectionCard>

          <UserIdentityCard
            userId={data?.metadata?.name ?? ''}
            readOnly
            showSessions
            canRevokeSessions
            className="shadow-none"
            passkeyCount={passkeys ? passkeys.items.length : undefined}
            emailVerification={emailVerification}
          />

          {maxmindGroups.network.length > 0 && (
            <SectionCard
              title={
                <span className="flex items-center gap-2">
                  <Globe className="h-4 w-4" />
                  <Trans>IP & Network</Trans>
                </span>
              }>
              <DescriptionList labelWidth="40%" items={maxmindGroups.network} />
            </SectionCard>
          )}

          {maxmindGroups.location.length > 0 && (
            <SectionCard
              title={
                <span className="flex items-center gap-2">
                  <MapPin className="h-4 w-4" />
                  <Trans>Location</Trans>
                </span>
              }>
              <DescriptionList labelWidth="40%" items={maxmindGroups.location} />
            </SectionCard>
          )}

          {maxmindGroups.email.length > 0 && (
            <SectionCard
              title={
                <span className="flex items-center gap-2">
                  <Mail className="h-4 w-4" />
                  <Trans>Email Domain</Trans>
                </span>
              }>
              <DescriptionList labelWidth="40%" items={maxmindGroups.email} />
            </SectionCard>
          )}

          <SectionCard
            title={
              <span className="flex items-center gap-2">
                <ENTITY_ICONS.fraud className="h-4 w-4" />
                <Trans>Fraud Assessment</Trans>
              </span>
            }
            description={<Trans>Latest fraud evaluation for this user</Trans>}>
            {isFraudLoading ? (
              <Text textColor="muted" size="sm">
                <Trans>Loading...</Trans>
              </Text>
            ) : isFraudError ? (
              <Text textColor="muted" size="sm">
                <Trans>Failed to load fraud evaluations.</Trans>
              </Text>
            ) : latestEval ? (
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
                  <div className="flex flex-col gap-1">
                    <Text textColor="muted" size="sm">
                      <Trans>Score</Trans>
                    </Text>
                    <FraudScore
                      score={latestEval.status?.compositeScore}
                      decision={latestEval.status?.decision}
                      size="xl"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Text textColor="muted" size="sm">
                      <Trans>Decision</Trans>
                    </Text>
                    <FraudDecisionBadge decision={latestEval.status?.decision} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Text textColor="muted" size="sm">
                      <Trans>Last Evaluated</Trans>
                    </Text>
                    <Text size="sm">
                      <DateTime date={latestEval.status?.lastEvaluationTime} variant="both" />
                    </Text>
                  </div>
                </div>
                <Button
                  theme="outline"
                  size="small"
                  icon={<ACTION_ICONS.externalLink size={16} />}
                  onClick={() =>
                    navigate(fraudRoutes.evaluations.detail(latestEval.metadata?.name ?? ''))
                  }>
                  <Trans>View Evaluation</Trans>
                </Button>
              </div>
            ) : (
              <Text textColor="muted" size="sm">
                <Trans>No fraud evaluations found for this user.</Trans>
              </Text>
            )}
          </SectionCard>
        </div>

        <SectionCard
          className="mt-4"
          title={
            <span className="flex items-center gap-2">
              <Shield className="h-4 w-4" />
              <Trans>Account Management</Trans>
            </span>
          }
          description={<Trans>Manage this user&apos;s platform access state</Trans>}>
          <div className="flex flex-col gap-4">
            {isPlatformAccessLoading ? (
              <Text textColor="muted" size="sm">
                <Trans>Loading...</Trans>
              </Text>
            ) : platformAccess ? (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <Text size="sm" weight="medium">
                      <Trans>Platform Access State</Trans>
                    </Text>
                    <Text textColor="muted" size="sm">
                      <Trans>
                        Controls whether this user can sign in and access the platform. Suspending
                        or rejecting requires a reason.
                      </Trans>
                    </Text>
                  </div>
                  <div className="flex items-center gap-2">
                    {isUpdatingAccess && (
                      <STATUS_ICONS.loading className="text-muted-foreground size-4 animate-spin" />
                    )}
                    <Select
                      value={currentState}
                      onValueChange={handleStateSelect}
                      disabled={isUpdatingAccess || pendingState !== null}>
                      <SelectTrigger className="w-44">
                        <SelectValue placeholder={t`Select state`} />
                      </SelectTrigger>
                      <SelectContent>
                        {PLATFORM_ACCESS_STATES.map((state) => (
                          <SelectItem key={state} value={state}>
                            {state}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Inline reason capture when moving to Suspended/Rejected */}
                {pendingState && (
                  <div className="border-warning/30 bg-warning/10 flex flex-col gap-2 rounded-md border p-3">
                    <Text size="sm" weight="medium">
                      <Trans>Reason for setting access to {pendingState}</Trans>
                    </Text>
                    <Textarea
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={t`Enter a reason (at least ${REASON_MIN_LENGTH} characters)...`}
                      rows={3}
                      autoFocus
                      disabled={isUpdatingAccess}
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        type="quaternary"
                        theme="borderless"
                        size="small"
                        onClick={cancelPendingState}
                        disabled={isUpdatingAccess}>
                        <Trans>Cancel</Trans>
                      </Button>
                      <Button
                        type="primary"
                        size="small"
                        loading={isUpdatingAccess}
                        disabled={reason.trim().length < REASON_MIN_LENGTH}
                        onClick={confirmPendingState}>
                        <Trans>Confirm</Trans>
                      </Button>
                    </div>
                  </div>
                )}

                {/* Read-only reason — only meaningful while Suspended or Rejected */}
                {!pendingState &&
                  (currentState === 'Suspended' || currentState === 'Rejected') &&
                  platformAccess.spec?.reason && (
                    <div className="bg-muted/40 rounded-md border p-3">
                      <Text size="sm" weight="medium" className="mb-1 block">
                        <Trans>Reason</Trans>
                      </Text>
                      <Text textColor="muted" size="sm">
                        {platformAccess.spec.reason}
                      </Text>
                    </div>
                  )}
              </div>
            ) : (
              <Text textColor="muted" size="sm">
                <Trans>No platform access record exists for this user yet.</Trans>
              </Text>
            )}

            {/* Phase C account recovery, beside the other admin action. Inert until infra
                flips RECOVERY_LINKS_ENABLED and the PolicyBinding exists; both answers come
                back as an error toast rather than a silent failure. */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <div className="flex flex-col gap-1">
                <Text size="sm" weight="medium">
                  <Trans>Passkey Recovery</Trans>
                </Text>
                <Text textColor="muted" size="sm">
                  <Trans>
                    Emails a one-time passkey setup link to the verified address on file. It expires
                    in about an hour and cannot be recalled.
                  </Trans>
                </Text>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="quaternary"
                  theme="borderless"
                  size="small"
                  onClick={() => setRecoveryLinksOpen(true)}>
                  <Trans>View sent links</Trans>
                </Button>
                <Tooltip
                  message={t`Email not verified — ask the user to sign up again to get a fresh verification link`}
                  hidden={emailVerified}
                  delayDuration={0}>
                  <span className="inline-flex">
                    <Button
                      theme="outline"
                      size="small"
                      icon={<KeyRound size={16} />}
                      disabled={!emailVerified}
                      onClick={() => setRecoveryDialogOpen(true)}>
                      <Trans>Send passkey recovery link</Trans>
                    </Button>
                  </span>
                </Tooltip>
              </div>
            </div>
          </div>
        </SectionCard>

        <UserRecoveryLinkDialog
          open={recoveryDialogOpen}
          user={data}
          onOpenChange={setRecoveryDialogOpen}
          onSuccess={refreshRecoveryLinks}
        />

        <UserRecoveryLinksDialog
          open={recoveryLinksOpen}
          onOpenChange={setRecoveryLinksOpen}
          userId={userId}
        />

        <DangerZoneCard
          deleteTitle={t`Delete User`}
          deleteDescription={t`Permanently delete this user and all associated data`}
          dialogTitle={t`Delete User`}
          dialogDescription={t`Are you sure you want to delete user "${data.spec?.givenName ?? ''} ${data.spec?.familyName ?? ''}"? This action cannot be undone.`}
          onConfirm={handleDeleteUser}
        />
      </div>
    </>
  );
}
