# 0012 – Defer organisation tenancy; individuals are never tenants

**Context.** The product is a social network for individuals. Organisations, business accounts, creator teams and
enterprise workspaces are plausible later, but there is no requirement yet. Forcing every user into a tenant would
add a `tenantId` predicate to every query for no benefit.
**Decision.** Do not implement tenancy now. The boundary for when it is added:

- **Identity stays global.** A `User` is a person and never belongs to a tenant. An `Organization` is a separate
  entity, and `OrganizationMembership (organizationId, userId, role)` links them (many-to-many, org roles separate from
  platform `Role`).
- **Ownership is explicit.** Org-owned content carries `organizationId` (nullable; NULL means personally owned). Never
  infer ownership from the author's membership.
- **Enforcement is server-side, in one place.** A membership/role check in the policy layer (like the visibility
  builders), applied to REST, WebSocket rooms, background jobs (the job payload carries `organizationId` and is
  re-authorised in the consumer), notifications and search filters. Cache keys for org-scoped data include
  `organizationId`.
- **Audit.** Org-level actions are written to `AuditLog` with the organisation as the target.
- **Tests.** Cross-tenant access e2e tests (member of A cannot read, write or search B's private data) are required
  before release.
  **Consequences.** No cost today. Adding organisations is additive (new tables, a nullable column, policy rules) rather
  than a migration of every row.
