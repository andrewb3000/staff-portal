# Active Context: gh-936

## Open Learnings

## Open Decisions
- `getProjectBillingBinding` (`billing-tools.ts`) reads `project.spec.organizationRef`, which doesn't exist, so it always answers "Project has no organization reference." Out of scope for gh-936; flagged to the developer.
- Org search results don't carry a project count (the index returns the org resource on its own); the overview lists projects instead. Agreed with the developer.

## Session Notes
- Search index helper, fuzzy org and project search, and member identities in `listOrgMembers` — Phase 1 complete.
