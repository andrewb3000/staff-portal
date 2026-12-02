/**
 * Product-area names by Kubernetes API group, for datum-ui's
 * `describeApiError`: a permission denial on a listed group names the area
 * ("Permission denied to view Billing.") instead of the raw resource.
 */
export const API_GROUP_LABELS: Readonly<Record<string, string>> = {
  'iam.miloapis.com': 'Access (IAM)',
  'quota.miloapis.com': 'Quotas',
  'notification.miloapis.com': 'Notifications',
  'services.miloapis.com': 'Services',
  'telemetry.miloapis.com': 'Telemetry',
  'billing.miloapis.com': 'Billing',
  'stripe.billing.miloapis.com': 'Billing',
};
