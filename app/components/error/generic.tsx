import { describeErrorPage } from './describe-error-page';
import { LogoIcon } from '@/components/logo/logo-icon';
import { LinkButton } from '@datum-cloud/datum-ui/button';
import { Card, CardContent } from '@datum-cloud/datum-ui/card';
import { ErrorContent } from '@datum-cloud/datum-ui/error-content';
import { Text } from '@datum-cloud/datum-ui/typography';
import { Trans } from '@lingui/react/macro';
import { HomeIcon } from 'lucide-react';
import { Link } from 'react-router';

interface GenericErrorProps {
  message: string;
  requestId?: string;
  /** The thrown error or route error body, so a permission denial can name its product area. */
  error?: unknown;
  /** The route error response's status. */
  status?: number;
}

const GenericError = ({ message, requestId, error, status }: GenericErrorProps) => {
  const described = describeErrorPage(error ?? message, status);

  return (
    <Card className="mx-4 w-full max-w-xl overflow-hidden">
      <CardContent className="flex min-h-125 flex-col items-center justify-center gap-6">
        <LogoIcon width={64} className="mb-4" />

        <div className="flex w-full max-w-xl flex-col gap-2">
          <Text as="p" size="2xl" weight="bold" className="w-full text-center">
            <Trans>Something glitched! Probably not your fault.</Trans>
          </Text>

          {requestId && (
            <Text as="div" size="xs" textColor="muted" className="text-center break-all">
              <strong>
                <Trans>Request ID:</Trans>
              </strong>{' '}
              {requestId}
            </Text>
          )}
          <ErrorContent
            variant="minimal"
            title={described.title}
            description={described.description}
            error={described.detail}
          />
        </div>
        <div className="flex items-center gap-2">
          <LinkButton as={Link} href="/" size="small" icon={<HomeIcon className="size-4" />}>
            <Trans>Back to Home</Trans>
          </LinkButton>
        </div>
      </CardContent>
    </Card>
  );
};

export default GenericError;
