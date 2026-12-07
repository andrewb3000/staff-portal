// Central route builders. Grouped to mirror the Milo nav (nav-config.ts):
// Customers · Marketing · Finance · Operations · Admin, then not-in-menu +
// account + root/auth. Keep each object's paths under its section's base URL.

// ───────────────────────────────── Customers (/customers) ─────────────────────────────────

// Customers → Users
export const userRoutes = {
  list: () => '/customers/users',
  /** The user page's default tab (see `routes/customer/user/detail/index.tsx`). */
  detail: (userId: string) => `/customers/users/${userId}`,
  overview: (userId: string) => `/customers/users/${userId}/overview`,
  accountRisk: (userId: string) => `/customers/users/${userId}/account-risk`,
  organization: (userId: string) => `/customers/users/${userId}/organizations`,
  notes: (userId: string) => `/customers/users/${userId}/notes`,
  contactGroups: (userId: string) => `/customers/users/${userId}/contact-groups`,
  emailActivity: (userId: string) => `/customers/users/${userId}/email-activity`,
  auditLogs: (userId: string) => `/customers/users/${userId}/audit-logs`,
} as const;

// Customers → Organizations
export const orgRoutes = {
  list: () => '/customers/organizations',
  detail: (orgName: string) => `/customers/organizations/${orgName}`,
  project: (orgName: string) => `/customers/organizations/${orgName}/projects`,
  member: (orgName: string) => `/customers/organizations/${orgName}/members`,
  domain: (orgName: string) => `/customers/organizations/${orgName}/domains`,
  edge: (orgName: string) => `/customers/organizations/${orgName}/albs`,
  dns: (orgName: string) => `/customers/organizations/${orgName}/dns`,
  activity: {
    root: (orgName: string) => `/customers/organizations/${orgName}/activity`,
    events: (orgName: string) => `/customers/organizations/${orgName}/activity/events`,
    auditLogs: (orgName: string) => `/customers/organizations/${orgName}/activity/audit-logs`,
  },
  quota: {
    usage: (orgName: string) => `/customers/organizations/${orgName}/quotas/usage`,
    grant: (orgName: string) => `/customers/organizations/${orgName}/quotas/grants`,
  },
  featureFlags: (orgName: string) => `/customers/organizations/${orgName}/feature-flags`,
  usage: (orgName: string) => `/customers/organizations/${orgName}/usage`,
  billing: (orgName: string) => `/customers/organizations/${orgName}/billing`,
} as const;

// Customers → Projects
export const projectRoutes = {
  list: () => '/customers/projects',
  detail: (projectName: string) => `/customers/projects/${projectName}`,
  emailActivity: (projectName: string) => `/customers/projects/${projectName}/email-activity`,
  quota: {
    usage: (projectName: string) => `/customers/projects/${projectName}/quotas/usage`,
    grant: (projectName: string) => `/customers/projects/${projectName}/quotas/grants`,
  },
  dns: {
    list: (projectName: string) => `/customers/projects/${projectName}/dns`,
    detail: (projectName: string, namespace: string, dnsName: string) =>
      `/customers/projects/${projectName}/dns/${namespace}/${dnsName}`,
  },
  domain: {
    list: (projectName: string) => `/customers/projects/${projectName}/domains`,
    detail: (projectName: string, namespace: string, domainName: string) =>
      `/customers/projects/${projectName}/domains/${namespace}/${domainName}`,
  },
  edge: {
    list: (projectName: string) => `/customers/projects/${projectName}/albs`,
    detail: (projectName: string, edgeName: string) =>
      `/customers/projects/${projectName}/albs/${edgeName}`,
  },
  activity: {
    root: (projectName: string) => `/customers/projects/${projectName}/activity`,
    events: (projectName: string) => `/customers/projects/${projectName}/activity/events`,
    auditLogs: (projectName: string) => `/customers/projects/${projectName}/activity/audit-logs`,
  },
  exportPolicy: {
    list: (projectName: string) => `/customers/projects/${projectName}/export-policies`,
    detail: (projectName: string, exportPolicyName: string) =>
      `/customers/projects/${projectName}/export-policies/${exportPolicyName}`,
  },
  secret: {
    list: (projectName: string) => `/customers/projects/${projectName}/secrets`,
    detail: (projectName: string, secretName: string) =>
      `/customers/projects/${projectName}/secrets/${secretName}`,
  },
  // Project-scoped plugin mount (`portal.page/project` extensions) — see
  // app/routes/customer/project/detail/plugins.tsx. `splat` is whatever path
  // the plugin's own page extension declared (e.g. a resource name).
  plugin: {
    mount: (projectName: string, slug: string) =>
      `/customers/projects/${projectName}/plugins/${slug}`,
    page: (projectName: string, slug: string, splat: string) =>
      `/customers/projects/${projectName}/plugins/${slug}/${splat}`,
  },
} as const;

// Customers → Resources: a tabbed page of global views across all projects.
export const resourceRoutes = {
  root: () => '/customers/resources',
} as const;

// Resources tab: Application Load Balancer (global view across all projects)
export const edgeRoutes = {
  list: () => '/customers/resources/albs',
} as const;

// Resources tab: DNS zones (global view across all projects)
export const dnsRoutes = {
  list: () => '/customers/resources/dns',
} as const;

// Resources tab: Domains (global view across all projects)
export const domainRoutes = {
  list: () => '/customers/resources/domains',
} as const;

// Customers → Billing Accounts
export const billingAccountRoutes = {
  list: () => '/customers/billing-accounts',
  detail: (orgName: string, accountName: string) =>
    `/customers/billing-accounts/${orgName}/${accountName}`,
  // The account's contract: what it's on, and the editor that sets one up
  // or changes its fees.
  contract: {
    root: (orgName: string, accountName: string) =>
      `/customers/billing-accounts/${orgName}/${accountName}/contract`,
    edit: (orgName: string, accountName: string) =>
      `/customers/billing-accounts/${orgName}/${accountName}/contract/edit`,
  },
  // The account's sections with a page of their own, beside its overview.
  invoices: (orgName: string, accountName: string) =>
    `/customers/billing-accounts/${orgName}/${accountName}/invoices`,
  activity: (orgName: string, accountName: string) =>
    `/customers/billing-accounts/${orgName}/${accountName}/activity`,
  // Payment terms applications: the review queue and one application.
  applications: {
    list: () => '/customers/billing-accounts/applications',
    detail: (orgName: string, applicationName: string) =>
      `/customers/billing-accounts/applications/${orgName}/${applicationName}`,
  },
} as const;

// Customers → Fraud & Abuse
export const fraudRoutes = {
  root: () => '/customers/fraud',
  evaluations: {
    list: () => '/customers/fraud',
    detail: (name: string) => `/customers/fraud/${name}`,
  },
  providers: {
    list: () => '/customers/fraud/providers',
    create: () => '/customers/fraud/providers/create',
    detail: (name: string) => `/customers/fraud/providers/${name}`,
  },
  policy: () => '/customers/fraud/policy',
} as const;

// ───────────────────────────────── Marketing (/marketing) ─────────────────────────────────

// Marketing → Contacts
export const contactRoutes = {
  list: () => '/marketing/contacts',
  create: () => '/marketing/contacts/create',
  detail: (namespace: string, contactName: string) =>
    `/marketing/contacts/${namespace}/${contactName}`,
  group: (namespace: string, contactName: string) =>
    `/marketing/contacts/${namespace}/${contactName}/groups`,
  notes: (namespace: string, contactName: string) =>
    `/marketing/contacts/${namespace}/${contactName}/notes`,
  emailsSent: (namespace: string, contactName: string) =>
    `/marketing/contacts/${namespace}/${contactName}/emails`,
  activity: (namespace: string, contactName: string) =>
    `/marketing/contacts/${namespace}/${contactName}/activity`,
} as const;

// Marketing → Contact Groups
export const contactGroupRoutes = {
  list: () => '/marketing/contact-groups',
  create: () => '/marketing/contact-groups/create',
  detail: (contactGroupName: string) => `/marketing/contact-groups/${contactGroupName}`,
  member: (contactGroupName: string) => `/marketing/contact-groups/${contactGroupName}/members`,
} as const;

// ───────────────────────────────── Operations (/operations) ─────────────────────────────────

// Operations → Activity
export const activityRoutes = {
  root: () => '/operations/activity',
  feed: () => '/operations/activity/feed',
  events: () => '/operations/activity/events',
  auditLogs: () => '/operations/activity/audit-logs',
  policies: {
    list: () => '/operations/activity/policies',
    detail: (policyName: string) => `/operations/activity/policies/${policyName}`,
    create: () => '/operations/activity/policies/new',
  },
} as const;

// Operations → Chainsaw Tests
export const chainsawTestRoutes = {
  list: () => '/operations/chainsaw-tests',
} as const;

// Operations → Email Activity
export const emailActivityRoutes = {
  list: () => '/operations/email-activity',
  detail: (namespace: string, emailName: string) =>
    `/operations/email-activity/${namespace}/${emailName}`,
} as const;

// ───────────────────────────────── Admin (/admin) ─────────────────────────────────

// Admin → Groups
export const groupRoutes = {
  list: () => '/admin/groups',
  detail: (namespace: string, groupName: string) => `/admin/groups/${namespace}/${groupName}`,
  member: (namespace: string, groupName: string) =>
    `/admin/groups/${namespace}/${groupName}/members`,
} as const;

// Admin → Service Catalog
export const serviceCatalogRoutes = {
  root: () => '/admin/service-catalog',
  list: () => '/admin/service-catalog',
  detail: (name: string) => `/admin/service-catalog/${name}`,
  // The built-in Overview, kept reachable when a plugin replaces Overview.
  details: (name: string) => `/admin/service-catalog/${name}/details`,
  consumers: (name: string) => `/admin/service-catalog/${name}/consumers`,
  approvals: (name: string) => `/admin/service-catalog/${name}/approvals`,
  // Service-scoped plugin mount (`portal.page/service` extensions) — see
  // app/routes/admin/service-catalog/detail/plugins.tsx. `splat` is whatever
  // path the plugin's own page extension declared.
  plugin: {
    mount: (name: string, slug: string) => `/admin/service-catalog/${name}/plugins/${slug}`,
    page: (name: string, slug: string, splat: string) =>
      `/admin/service-catalog/${name}/plugins/${slug}/${splat}`,
  },
} as const;

// Admin → Offers (sibling of Service Catalog)
export const offerRoutes = {
  root: () => '/admin/offers',
  list: () => '/admin/offers',
  create: () => '/admin/offers/create',
  detail: (name: string) => `/admin/offers/${name}`,
} as const;

// ───────────────────────────────── Account (/profile) ─────────────────────────────────

export const profileRoutes = {
  settings: () => '/profile/settings',
  sessions: () => '/profile/sessions',
} as const;

// ───────────────────────────────── Plugins (/plugins) ─────────────────────────────────

// Platform-wide plugin mount (`portal.page/platform` extensions) — see
// app/routes/plugins.tsx. `splat` is whatever path the plugin's own page
// extension declared.
export const pluginRoutes = {
  mount: (slug: string) => `/plugins/${slug}`,
  page: (slug: string, splat: string) => `/plugins/${slug}/${splat}`,
  /** A mount-relative path from a nav extension: `""` (or `"/"`) is the mount itself. */
  navPath: (slug: string, path: string) => {
    const splat = path.replace(/^\/+/, '').replace(/\/+$/, '');
    return splat === '' ? `/plugins/${slug}` : `/plugins/${slug}/${splat}`;
  },
} as const;

// ───────────────────────────────── Aggregate + root/auth ─────────────────────────────────

// Single entry point; the nested keys mirror the sections above. Prefer the
// named `*Routes` exports in code — this object is handy for generic lookups.
export const routes = {
  // Root & auth
  dashboard: () => '/',
  login: () => '/login',
  logout: () => '/logout',
  // Expired session: clears stale cookies, then logs in again and returns to `redirectTo`.
  reauth: (redirectTo: string) => `/auth/reauth?redirectTo=${encodeURIComponent(redirectTo)}`,
  authCallback: () => '/auth/callback',
  sessionExpired: () => '/error/session-expired',
  oauthError: () => '/error/oauth-error',

  // Customers
  users: userRoutes,
  organizations: orgRoutes,
  projects: projectRoutes,
  resources: resourceRoutes,
  edges: edgeRoutes,
  dns: dnsRoutes,
  domains: domainRoutes,
  billingAccounts: billingAccountRoutes,
  fraud: fraudRoutes,

  // Marketing
  contacts: contactRoutes,
  contactGroups: contactGroupRoutes,

  // Operations
  activity: activityRoutes,
  chainsawTests: chainsawTestRoutes,
  emailActivity: emailActivityRoutes.list,
  emailActivityDetail: emailActivityRoutes.detail,

  // Admin
  groups: groupRoutes,
  serviceCatalog: serviceCatalogRoutes,
  offers: offerRoutes,

  // Account
  profile: profileRoutes,

  // Plugins
  plugins: pluginRoutes,
} as const;

/**
 * Links into the customer-facing Cloud Portal. `baseUrl` is the
 * CLOUD_PORTAL_URL env; without it (or an org) there's nothing to link to.
 */
export const cloudPortalUrls = {
  org: (baseUrl: string | undefined, orgName: string, path = ''): string | null =>
    baseUrl && orgName ? `${baseUrl}/org/${orgName}${path}` : null,
  orgBilling: (baseUrl: string | undefined, orgName: string): string | null =>
    cloudPortalUrls.org(baseUrl, orgName, '/billing'),
};
