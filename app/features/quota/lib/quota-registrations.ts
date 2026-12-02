import type { ComMiloapisQuotaV1Alpha1ResourceRegistration } from '@openapi/quota.miloapis.com/v1alpha1';

/**
 * What staff can grant a consumer, from the platform's ResourceRegistrations
 * (#350). Pure; the Create Grant dialog does the requests.
 */

type Registration = ComMiloapisQuotaV1Alpha1ResourceRegistration;
type ConsumerKind = 'Organization' | 'Project';

const DISPLAY_NAME_ANNOTATION = 'kubernetes.io/display-name';
const FEATURE_FLAG_COMPONENT = 'feature-flags';

export interface GrantableResource {
  resourceType: string;
  displayName: string;
  description?: string;
  /** Unit staff type the amount in, e.g. "zones". */
  displayUnit: string;
  /** Base units per display unit: grants store `amount × factor`. */
  unitConversionFactor: number;
  /** Who receives grants for this resource. */
  consumerType: { apiGroup: string; kind: ConsumerKind };
}

/** Feature flags are granted from their own page, which records who turned them on. */
const isFeatureFlag = (registration: Registration): boolean =>
  registration.metadata?.labels?.['app.kubernetes.io/component'] === FEATURE_FLAG_COMPONENT ||
  // The generated type predates the Feature type.
  (registration.spec?.type as string) === 'Feature';

/**
 * Registrations the quota system marked inactive (Active=False) would reject a
 * grant, so it would never count. One with no conditions yet is still allowed.
 */
const isInactive = (registration: Registration): boolean =>
  (registration.status?.conditions ?? []).some(
    (condition) => condition.type === 'Active' && condition.status === 'False'
  );

const toGrantableResource = (
  registration: Registration,
  consumerKind: ConsumerKind
): GrantableResource => ({
  resourceType: registration.spec.resourceType,
  displayName:
    registration.metadata?.annotations?.[DISPLAY_NAME_ANNOTATION] ?? registration.spec.resourceType,
  ...(registration.spec.description && { description: registration.spec.description }),
  displayUnit: registration.spec.displayUnit,
  unitConversionFactor: registration.spec.unitConversionFactor || 1,
  consumerType: { apiGroup: registration.spec.consumerType.apiGroup, kind: consumerKind },
});

/** A unit worth showing next to an amount: not a bare number like "1". */
export const isNamedUnit = (unit: string): boolean => !/^\d+$/.test(unit.trim());

/** Active resources that can be granted to an Organization or a Project, by name. */
export function grantableResources(
  registrations: readonly Registration[],
  consumerKind: ConsumerKind
): GrantableResource[] {
  return registrations
    .filter((registration) => registration.spec?.consumerType?.kind === consumerKind)
    .filter((registration) => !isFeatureFlag(registration))
    .filter((registration) => !isInactive(registration))
    .map((registration) => toGrantableResource(registration, consumerKind))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** The amount to store on a grant, in base units, for an amount in display units. */
export const toBaseAmount = (displayAmount: number, resource: GrantableResource): number =>
  Math.round(displayAmount * resource.unitConversionFactor);
