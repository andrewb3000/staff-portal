import { STATUS_ICONS } from '@/utils/config/icons.config';
import { Alert, AlertDescription } from '@datum-cloud/datum-ui/alert';
import { useLingui } from '@lingui/react/macro';

/** Names past this many fold into "and N more", so a broad outage stays one line. */
const MAX_NAMED_PROJECTS = 5;

interface ProjectsLoadWarningProps {
  readonly projects: readonly string[];
}

/**
 * Above an org-wide list built from one query per project: says which
 * projects failed, so the rows below don't pass for the whole organization.
 */
export function ProjectsLoadWarning({ projects }: ProjectsLoadWarningProps) {
  const { t } = useLingui();
  const named = projects.slice(0, MAX_NAMED_PROJECTS).join(', ');
  const more = projects.length - MAX_NAMED_PROJECTS;
  const names = more > 0 ? t`${named} and ${more} more` : named;

  return (
    <Alert variant="warning">
      <STATUS_ICONS.warning className="size-4" />
      <AlertDescription>
        {t`Some projects couldn't be loaded, so this list may be missing items from: ${names}`}
      </AlertDescription>
    </Alert>
  );
}
