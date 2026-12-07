import { IdentityItem } from './identity-item';
import { IdentityItemSkeleton } from './identity-item-skeleton';
import { BadgeState } from '@/components/badge';
import { DateTime } from '@/components/date';
import { DialogConfirm } from '@/components/dialog';
import GitHubIcon from '@/components/icon/github';
import GoogleIcon from '@/components/icon/google';
import { useEnv } from '@/hooks';
import type { GqlSession } from '@/resources/gql/session.gql';
import {
  useDeleteSessionMutation,
  useIdentityListQuery,
  useSessionListEnrichedQuery,
} from '@/resources/request/client';
import { ACTION_ICONS, STATUS_ICONS } from '@/utils/config/icons.config';
import { Button, LinkButton } from '@datum-cloud/datum-ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@datum-cloud/datum-ui/card';
import { Popover, PopoverContent, PopoverTrigger } from '@datum-cloud/datum-ui/popover';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Text, Title } from '@datum-cloud/datum-ui/typography';
import { Plural, Trans, useLingui } from '@lingui/react/macro';
import { ComMiloapisIamV1Alpha1User } from '@openapi/iam.miloapis.com/v1alpha1';
import { FingerprintPattern, GlobeIcon, KeyRound, MailIcon } from 'lucide-react';
import { ComponentType, SVGProps, useState } from 'react';

/**
 * The three answers support needs from milo's two-valued `status.emailVerification`
 * (passkey Phase C / C11). `NotSynced` is the absent field: zitadel-provider has not
 * written one yet, which is not the same as an address nobody ever verified. Only
 * `Verified` may send a recovery link.
 */
export type EmailVerificationState = 'Verified' | 'Unverified' | 'NotSynced';

/** What the auth provider says about this user's email address, and whether it has said. */
export const emailVerificationState = (user: ComMiloapisIamV1Alpha1User): EmailVerificationState =>
  user.status?.emailVerification ?? 'NotSynced';

const PROVIDERS: Record<string, { label: string; Icon: ComponentType<SVGProps<SVGSVGElement>> }> = {
  email: { label: 'Email', Icon: MailIcon },
  google: { label: 'Google', Icon: GoogleIcon },
  github: { label: 'GitHub', Icon: GitHubIcon },
};

export const UserIdentityCard = ({
  userId,
  readOnly = false,
  showSessions = false,
  canRevokeSessions = false,
  className,
  passkeyCount,
  emailVerification,
}: {
  userId: string;
  readOnly?: boolean;
  showSessions?: boolean;
  /**
   * Adds a Revoke action to each session row, for staff ending a customer's session.
   * Independent of `readOnly`, which keeps the rest of the card read-only.
   */
  canRevokeSessions?: boolean;
  className?: string;
  /** Enrolled passkeys. Omit when the caller could not read them — the row is then hidden. */
  passkeyCount?: number;
  /**
   * From `status.emailVerification`; see {@link emailVerificationState}. Omit when the
   * caller could not read it — the badge is then hidden.
   */
  emailVerification?: EmailVerificationState;
}) => {
  const { t } = useLingui();
  // "Not synced" is deliberately its own badge rather than a second way of saying
  // Unverified — support reads it as "ask again later", not "this address never passed".
  const badges: Record<EmailVerificationState, { state: string; message: string }> = {
    Verified: { state: 'true', message: t`Verified` },
    Unverified: { state: 'false', message: t`Unverified` },
    NotSynced: { state: 'unknown', message: t`Not synced` },
  };
  const { data: identities, isLoading: isLoadingIdentities } = useIdentityListQuery(userId);
  const { data: sessionItems = [], isLoading: isLoadingSessions } = useSessionListEnrichedQuery(
    showSessions ? userId : ''
  );
  const sortedSessions = [...sessionItems].sort((a, b) =>
    (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
  );
  const env = useEnv();
  const deleteSession = useDeleteSessionMutation();
  const [sessionToRevoke, setSessionToRevoke] = useState<GqlSession | null>(null);
  const sessionName = (session: GqlSession) => session.ipAddress ?? t`Unknown IP`;

  // A failure throws: DialogConfirm stays open and shows its one error toast.
  const revokeSession = async (session: GqlSession) => {
    // The mutation invalidates every ['sessions', ...] query, which refetches this list.
    await deleteSession.mutateAsync({ userId, sessionName: session.id });
    toast.success(t`Session revoked`);
  };

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FingerprintPattern className="h-4 w-4" />
          <Trans>Account Identities</Trans>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {/* What support needs before sending a recovery link: how many passkeys this account
            has, and whether its address is verified at all (an unverified one gets a
            rejection, not a link). */}
        {(passkeyCount !== undefined || emailVerification !== undefined) && (
          <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2">
            {passkeyCount !== undefined && (
              <span className="flex items-center gap-2">
                <KeyRound className="text-muted-foreground size-3.5" />
                <Text size="sm">
                  <Plural value={passkeyCount} one="# passkey" other="# passkeys" />
                </Text>
              </span>
            )}
            {emailVerification !== undefined && (
              <span className="flex items-center gap-2">
                <MailIcon className="text-muted-foreground size-3.5" />
                <BadgeState {...badges[emailVerification]} />
              </span>
            )}
          </div>
        )}

        {isLoadingIdentities ? (
          <IdentityItemSkeleton count={1} showActions />
        ) : (
          <div className="divide-stepper-line flex flex-col divide-y">
            {identities?.data?.data?.items?.map((identity) => {
              const provider = identity.status?.providerName?.toLowerCase() ?? 'email';
              const providerMeta = PROVIDERS?.[provider];
              return (
                <IdentityItem
                  key={identity.metadata?.name}
                  className="py-2"
                  icon={
                    providerMeta ? (
                      <providerMeta.Icon className="size-3.5" />
                    ) : (
                      <MailIcon className="size-3.5" />
                    )
                  }
                  label={providerMeta?.label ?? 'Email address'}
                  sublabel={identity.status?.username}
                  middleContent={
                    // TODO: Enable this when we have a way to get the last used date
                    // <Text size="xs" className="text-foreground/80 text-center">Last used Jun 4</Text>
                    undefined
                  }
                  rightContent={
                    readOnly ? undefined : (
                      <>
                        {provider === 'github' && (
                          <Popover>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                className="focus-visible:ring-ring flex cursor-pointer items-center gap-2.5 rounded-sm focus-visible:ring-2 focus-visible:outline-none">
                                <STATUS_ICONS.alert size={12} className="text-primary" />
                                <Text size="xs" textColor="primary" className="underline">
                                  <Trans>How to update your GitHub email</Trans>
                                </Text>
                              </button>
                            </PopoverTrigger>
                            <PopoverContent align="end" className="w-80 p-0">
                              <div className="flex flex-col gap-3.5 p-4">
                                <Title as="h4" level={7} weight="semibold">
                                  <Trans>Updating email addresses for GitHub identities</Trans>
                                </Title>
                                <Text as="p" size="xs" className="text-wrap">
                                  <Trans>
                                    Email addresses for GitHub identities should be updated through
                                    GitHub
                                  </Trans>
                                </Text>
                                <ul className="list-outside list-decimal space-y-3.5 pl-4 text-xs text-wrap">
                                  <li>
                                    <Trans>Log out of Datum</Trans>
                                  </li>
                                  <li>
                                    <Trans>
                                      Change your Primary Email in GitHub (your primary email)
                                    </Trans>
                                  </li>
                                  <li>
                                    <Trans>Log out of GitHub</Trans>
                                  </li>
                                  <li>
                                    <Trans>
                                      Log back into GitHub (with the new, desired email set as
                                      primary)
                                    </Trans>
                                  </li>
                                  <li>
                                    <Trans>Log back into Datum</Trans>
                                  </li>
                                </ul>
                              </div>
                            </PopoverContent>
                          </Popover>
                        )}
                        <LinkButton
                          href={`${env?.AUTH_OIDC_ISSUER}/ui/v2/login/idp/link`}
                          target="_blank"
                          rel="noopener noreferrer"
                          theme="outline"
                          size="small"
                          icon={<ACTION_ICONS.externalLink size={12} />}
                          iconPosition="right">
                          <Trans>Manage</Trans>
                        </LinkButton>
                      </>
                    )
                  }
                />
              );
            })}
          </div>
        )}

        {showSessions && (
          <div className="mt-6">
            <Text size="sm" weight="medium" className="mb-3 block">
              <Trans>Active Sessions</Trans>
            </Text>
            {isLoadingSessions ? (
              <IdentityItemSkeleton count={1} showActions={false} />
            ) : sessionItems.length === 0 ? (
              <Text textColor="muted" size="sm">
                <Trans>No active sessions.</Trans>
              </Text>
            ) : (
              <div
                // Cap visible rows at ~4 and scroll for the rest. Each
                // IdentityItem is ~50px (size-8.5 icon + py-2), so
                // max-h-52 keeps the 5th+ row just out of view to
                // hint there's more.
                className="divide-stepper-line flex max-h-52 flex-col divide-y overflow-y-auto pr-1">
                {sortedSessions.map((session) => {
                  const locationLabel = session.location?.formatted;
                  const uaLabel = session.userAgent?.formatted;
                  const sublabelParts = [uaLabel, locationLabel].filter(Boolean);
                  return (
                    <IdentityItem
                      key={session.id}
                      className="py-2"
                      icon={<GlobeIcon className="size-3.5" />}
                      label={sessionName(session)}
                      sublabel={sublabelParts.length ? sublabelParts.join(' · ') : session.id}
                      middleContent={
                        session.createdAt ? (
                          <Text size="xs" className="text-foreground/80 text-center">
                            <Trans>Created</Trans>{' '}
                            <DateTime date={session.createdAt} variant="relative" />
                          </Text>
                        ) : undefined
                      }
                      rightContent={
                        canRevokeSessions ? (
                          <Button
                            type="danger"
                            theme="outline"
                            size="small"
                            icon={<ACTION_ICONS.delete size={12} />}
                            aria-label={t`Revoke session from ${sessionName(session)}`}
                            onClick={() => setSessionToRevoke(session)}>
                            <Trans>Revoke</Trans>
                          </Button>
                        ) : undefined
                      }
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}
      </CardContent>

      {canRevokeSessions && (
        <DialogConfirm
          open={!!sessionToRevoke}
          onOpenChange={(open) => !open && setSessionToRevoke(null)}
          title={t`Revoke session`}
          description={t`Revoke the session from ${sessionToRevoke ? sessionName(sessionToRevoke) : ''}? The user is signed out on that device and has to sign in again.`}
          confirmText={t`Revoke`}
          cancelText={t`Cancel`}
          variant="destructive"
          onConfirm={async () => {
            if (sessionToRevoke) await revokeSession(sessionToRevoke);
          }}
        />
      )}
    </Card>
  );
};
