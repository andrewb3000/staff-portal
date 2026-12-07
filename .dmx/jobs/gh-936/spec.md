---
ticket: gh-936
branch: feature-gh-936-improve-patchs-org-and-billing-account
summary: Improve Patch's org and billing account lookup and add an org overview tool
ticketing: github-issues
---

# Improve Patch's org and billing account lookup and add an org overview tool

**Ticket:** [#936](https://github.com/datum-cloud/staff-portal/issues/936)
**Type:** feature
**Branch:** feature-gh-936-improve-patchs-org-and-billing-account

---

## Context
Patch, the staff portal assistant, struggles to find an organization, its billing accounts, what has happened to them and what needs doing. `searchOrganizations` and `searchProjects` only match an exact resource ID, the per-account billing tools need the org ID first, and answering "what's going on with X" takes more tool calls than the 10-step limit on a chat turn (`stopWhen: stepCountIs(10)` in `app/server/routes/assistant.ts`) allows.

## Scope
- `app/modules/assistant/tools/customer-tools.ts`
  - `searchOrganizations` and `searchProjects`: fuzzy match on name, display name and company name, with exact ID as the fallback. Results carry display name, company, type, onboarding state and project count.
  - `listOrgMembers`: read `spec.userRef` (it reads `spec.member`, which doesn't exist) and resolve each member's email and name.
- `app/modules/assistant/tools/billing-tools.ts`
  - New `findBillingAccounts`: find accounts across the platform by display name, business name, contact email or account ID, reading every page. Each hit returns its org.
  - New `getOrganizationOverview(orgName)`: org details and onboarding state, members, projects and the billing account funding each, every billing account with its standing, offer or contract and attention issues, recent activity, and a ranked "needs action" list.
- `app/modules/assistant/tools/billing-summaries.ts`: an org-scoped summary composed from the existing account attention, standing and contract summaries.
- `app/modules/assistant/system-prompt.ts`: describe the new tools and route "tell me about X" and "what's going on with X" through search, then the overview.
- Unit tests next to the changed modules for the new summaries and the membership mapping.

## Out of Scope
- Write tools of any kind. Billing tools stay read-only.
- Raising the 10-step limit on assistant turns.
- Changes to the staff portal UI pages, the generated OpenAPI or GraphQL code, or the upstream search index.
- Activity older than 30 days (the activity API rejects ranges over 720h).

## Technical Approach
- Server-side assistant tools only (`app/modules/assistant/tools/*`), built with the `ai` package's `tool()` and zod input schemas, calling upstream through `datumGet` / `datumPost` and `datumListAll` as the existing tools do.
- Org and project search: a `ResourceSearchQuery` against `search.miloapis.com` targeting `Organization` / `Project`, sorted by `relevanceScore` (as `searchUsers` and the UI's `searchAllQuery` do), with an exact `metadata.name` lookup as the fallback.
- `findBillingAccounts` walks `billing.miloapis.com/v1alpha1/billingaccounts` with `datumListAll` and filters on name, display name (`getBillingAccountDisplayName`), `contactInfo.businessName` and `contactInfo.email`, and on the owning org's display name (resolved through the same org search), reporting `truncatedList` like the other platform-wide tools.
- `getOrganizationOverview` reads the org's billing lists once (accounts, bindings, payment methods, entitlements, invoices) and reuses `summarizeAccountStanding`, `summarizeEntitlement` and `summarizeAccountAttention` per account, so it applies the same checks as `getBillingAccount` and `listBillingAccountsNeedingAttention`. Checks that couldn't run go in `notChecked`, never reported as passing or failing. Archived accounts are left out. Recent activity is the org's billing activity (the `getBillingActivity` query) over the last 7 days.
- Results carry `url` fields from `routes.config.ts` helpers, as every other tool does.

---

## Questions
<!-- Answer each question before running /dmx/plan. -->

1. Should org and project search use the search index (`ResourceSearchQuery`, ranked by relevance, but only as good as what the index stores for display and company names), or the gateway organization list that the UI's org list walks and filters client-side (complete, but reads every org on each call)?
   Answer: Search index (`ResourceSearchQuery` targeting `Organization` / `Project`), ranked by relevance, with exact ID as the fallback.

2. Should `findBillingAccounts` also match on the owning org's display name, so "Acme" finds Acme's accounts even when the account is named something else? That means reading the org list as well as the billing accounts.
   Answer: Yes. Match on the owning org's display name as well as the account's own fields.

3. For "recent activity" in the overview: billing activity only (what `getBillingActivity` returns), or billing activity plus the org's human audit-log writes (what `queryActivityLogs` returns for the org namespace)? And how many entries should it include before pointing to the Activity page?
   Answer: Billing activity only (what `getBillingActivity` returns), last 7 days.

4. Should the overview include archived billing accounts (listed, with no checks run), or leave them out as `listBillingAccountsNeedingAttention` does?
   Answer: No. Leave archived accounts out, as `listBillingAccountsNeedingAttention` does.
