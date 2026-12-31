---
name: cookbook-catalog-audit
description: Audit published Le CoookBoook recipes, quantities, timings, photos or catalog fields using the public API. Use for read-only catalog investigations and recipe data reviews.
---

# Audit published cookbook data

Read [production and fallback audits](../../../AGENTS.md#production-and-fallback-audits). Identify which catalog the request concerns. Keep the source and revision clear in the findings.

- For production, use the deployed `neonBackendUrl` and the [Neon manifest and batch protocol](../../../docs/neon.md#verify-the-live-neon-cookbook). Include all manifest entries in a full audit. Fetch missing bodies at the same revision in batches of at most 250 IDs. If the catalog changes during retrieval, refresh the manifest before combining results. Record any coverage gaps.
- For an explicitly requested Drive fallback audit, follow [cookbook-apps-script](../cookbook-apps-script/SKILL.md). The saved guest favourites scope can reference the old Drive deployment while Neon is serving the live cookbook.
- Distinguish saved fields from display conversions, scaled servings and inferred cooking estimates. Report the scope, counts and affected recipe IDs with enough field-level evidence to review the findings. Keep an audit read-only unless the user separately requests edits. Keep private data, credentials and local environment files out of reports.
