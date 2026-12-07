import { describeToastError } from '@/components/error/describe-toast-error';
import { toApiErrorLike } from '@/utils/errors/api-error-like';
import { Text } from '@datum-cloud/datum-ui/typography';
import { useLingui } from '@lingui/react/macro';

interface ListTableErrorProps {
  readonly error: unknown;
  /** The list's plural noun, e.g. "organizations", for the headline. */
  readonly resourceLabel?: string;
}

/**
 * Shown in place of the empty message when the list failed to load, so a
 * failure doesn't read as "No X found". Under the headline it gives the same
 * explanation as the error toast.
 */
export function ListTableError({ error, resourceLabel }: ListTableErrorProps) {
  const { t } = useLingui();
  const { title, message } = describeToastError(toApiErrorLike(error));
  const headline = resourceLabel ? t`Couldn't load ${resourceLabel}` : t`Couldn't load this list`;
  const explanation = [title, message].filter(Boolean).join(' ');

  return (
    <div role="alert" className="flex flex-col items-center gap-1 py-6 text-center">
      <Text size="sm" weight="medium">
        {headline}
      </Text>
      {explanation && (
        <Text size="sm" textColor="muted" className="max-w-md">
          {explanation}
        </Text>
      )}
    </div>
  );
}
