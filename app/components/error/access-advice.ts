import { t } from '@lingui/core/macro';

/** What datum-ui advises for a permission denial: it names a project. */
const PROJECT_ACCESS_ADVICE = 'Ask an administrator of this project for access.';

/**
 * datum-ui's advice for a permission denial names the project, but staff-portal
 * has no project scope, so errors use wording that fits every page.
 */
export function describedAdvice(description: string | undefined): string | undefined {
  return description === PROJECT_ACCESS_ADVICE ? t`Ask an administrator for access.` : description;
}
