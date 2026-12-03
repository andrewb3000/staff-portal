import { STATUS_ICONS } from '@/utils/config/icons.config';
import { userRoutes } from '@/utils/config/routes.config';
import { Alert, AlertDescription } from '@datum-cloud/datum-ui/alert';
import { Trans } from '@lingui/react/macro';
import { Link } from 'react-router';

type Props = {
  /** The user this contact is linked to. */
  userId: string;
  /** The user's name or email, for the banner text; falls back to the id. */
  userName?: string;
};

/**
 * Shown on a secondary contact's page: the contact belongs to a user whose page
 * shows their primary contact, so this page's notes and groups are this
 * contact's own. Links to the user page.
 */
export function ContactUserBanner({ userId, userName }: Props) {
  const name = userName || userId;
  return (
    <Alert variant="info" data-testid="contact-user-banner">
      <STATUS_ICONS.info className="h-4 w-4" />
      <AlertDescription>
        <span>
          <Trans>
            This contact belongs to{' '}
            <Link to={userRoutes.detail(userId)} className="underline">
              {name}
            </Link>
            . The user page shows their primary contact; the notes and contact groups here are this
            contact&apos;s own.
          </Trans>
        </span>
      </AlertDescription>
    </Alert>
  );
}
