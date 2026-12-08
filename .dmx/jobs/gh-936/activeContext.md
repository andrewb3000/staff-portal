# Active Context: gh-936

## Open Learnings
- `listOrgProjects` (`customer-tools.ts`) reads `spec.displayName`, which projects don't have; `projectDisplayName(metadata)` is the right read. Out of scope; not changed.

## Open Decisions
- `getProjectBillingBinding` (`billing-tools.ts`) reads `project.spec.organizationRef`, which doesn't exist, so it always answers "Project has no organization reference." Out of scope for gh-936; flagged to the developer.
- Org search results don't carry a project count (the index returns the org resource on its own); the overview lists projects instead. Agreed with the developer.
- `findBillingAccounts` also matches the account's contact name, and the overview reports `archivedAccountCount`; both beyond the spec, reported to the developer.

## Session Notes
- Search index helper, fuzzy org and project search, and member identities in `listOrgMembers` — Phase 1 complete.
- `findBillingAccounts`, `summarizeOrganizationOverview` and `getOrganizationOverview` — Phase 2 complete.
- System prompt routes single-org questions through search, then `getOrganizationOverview`; full test, typecheck, lint and format checks pass — Phase 3 complete.
- PR opened for: Patch org and billing account lookup and the org overview tool.
- Overview walks every page of projects, accounts and bindings; funding is unknown, not unbound, when bindings stop early (review on #941).
- Overview needs every account before flagging noBillingAccount, and gives a null linked project count when the bindings are incomplete and billing has no count (second review on #941).
