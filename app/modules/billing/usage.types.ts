export interface MeterPoint {
  timestamp: number;
  value: number;
}

/** One grouped series within a dimension breakdown (e.g. region=us-east-1). */
export interface MeterBreakdownSeries {
  /** The dimension value this series belongs to (e.g. `us-east-1`, `claude`). */
  groupValue: string;
  /** Usage over the whole range, using the meter's aggregation. */
  total: number;
  values: MeterPoint[];
}

/** All grouped series for a single dimension of a meter. */
export interface MeterDimensionBreakdown {
  dimension: string;
  series: MeterBreakdownSeries[];
}

/**
 * What usage costs in an ISO 4217 currency, before taxes and credits.
 * `amount` is after the Offer's discounts: what the invoice charges.
 */
export interface UsageSpend {
  amount: number;
  currency: string;
  /**
   * What the usage costs before the Offer's discounts, at the account's own
   * rates. Unset when the API doesn't report it.
   */
  beforeDiscounts?: number;
  /** What the discounts take off `beforeDiscounts`; set with it. */
  discount?: number;
}

export interface MeterSeries {
  /** `MeterDefinition.metadata.name`. */
  meterDefinition: string;
  /** Canonical meter name from `MeterDefinition.spec.meterName`. */
  meterName?: string;
  label: string;
  /** Daily buckets across the queried range, zero-filled; empty when no usage. */
  values: MeterPoint[];
  /**
   * Usage over the whole range from `UsageQuery`, using the meter's
   * aggregation (correct for Max, Latest, Average… not just Sum).
   */
  total: number;
  /** Plain-English explanation from `MeterDefinition.spec.description`. */
  description?: string;
  /** UCUM unit from `MeterDefinition.spec.measurement.unit` (e.g. `By`, `s`). */
  unit?: string;
  /** Rollup function from `MeterDefinition.spec.measurement.aggregation`. */
  aggregation?: string;
  /** Group-by keys from `MeterDefinition.spec.measurement.dimensions`. */
  dimensions?: string[];
  /** Owning service group id, e.g. `compute.miloapis.com`. */
  groupId?: string;
  /** Human-readable group title, e.g. `Compute`. */
  groupTitle?: string;
  /**
   * Optional usage ceiling for the period. Unused today — billing has no
   * usage caps; resource quotas live on AllowanceBucket / Quotas UI.
   */
  limit?: number;
  /** Per-dimension grouped series, when the meter declares dimensions. */
  breakdowns?: MeterDimensionBreakdown[];
  /** What the usage costs, from `UsageQuery`; unset when no plan prices it. */
  spend?: UsageSpend;
  /** Why `spend` could not be computed. */
  spendError?: string;
}

export interface MeterDefinition {
  /** `MeterDefinition.metadata.name`, how `UsageQuery` references meters. */
  name: string;
  /** Canonical meter name from `MeterDefinition.spec.meterName`. */
  meterName: string;
  displayName: string;
  description?: string;
  unit?: string;
  aggregation?: string;
  dimensions?: string[];
  /** Dimensions the billing pipeline adds, e.g. `project_name`. */
  systemDimensions?: string[];
  monitoredResourceTypes?: string[];
}

/** A service-scoped grouping of meters surfaced in the usage dashboard. */
export interface UsageGroup {
  id: string;
  title: string;
  meterDefinitions: string[];
}

export type UsageFetchStatus = 'ok' | 'insufficient-permissions' | 'no-billing-account';

export interface UsageFetchResult {
  status: UsageFetchStatus;
  meters: MeterSeries[];
  /** Meters bucketed by owning service, in display order. */
  groups?: UsageGroup[];
  days: number;
  message?: string;
  /** When set, usage is narrowed to a single project. */
  projectId?: string;
  /** What all the usage costs together, from `UsageQuery`. */
  spend?: UsageSpend;
  /** Why `spend` is left out, e.g. a meter could not be priced. */
  spendError?: string;
}

export interface UsageBillingCycleOption {
  value: 'current' | 'previous';
  label: string;
}

/** Payload returned by `GET /api/usage/dashboard` and `loadOrgUsageDashboard`. */
export interface OrgUsageDashboardData {
  usage: UsageFetchResult;
  selectedProject: string;
  billingCycles: UsageBillingCycleOption[];
  selectedBillingCycle: 'current' | 'previous';
  /** The billing account couldn't be read, so the cycles are calendar months. */
  billingCycleUnavailable?: boolean;
}
