# Multi-tenancy: decision, architecture and isolation rules

## 1. Is multi-tenancy required today? — No

PROJECT_NOVA is a social network of **individual users**. Every resource is owned by one person; sharing is expressed by
the privacy model (follow graph, private accounts, blocks), not by workspaces. Introducing a tenant column on every
table now would add risk (a missing filter is a data leak) for no product benefit, so **no tenant model is implemented**
and ordinary accounts carry no tenant concept at all. This document records the decision (ADR
[`0009`](../decisions/0009-multi-tenancy-not-yet.md)), the triggers that would change it, and the design that must be
followed when it does — so that adding organizations later is an extension, not a rewrite.

What exists today that the design builds on: the single enforcement point for staff actions (`EnforcementService`),
the global guard pipeline, the account-state cache, audit logging, key-prefixed object storage (`videos/…`, `chat/…`,
`verification/…`), BullMQ jobs with explicit payloads, and per-user Socket.IO rooms (`user:<id>`).

## 2. Triggers (when to implement)

Start the tenant work when at least one of these becomes a product requirement: business/enterprise **workspaces** with
several members editing the same content; **creator teams** sharing one channel; organization-level billing or SSO;
data-residency or contractual isolation per customer. A verified _business account_ (`accountType = BUSINESS`) is **not**
a tenant: it is still one individual user.

## 3. Target architecture

**Model (shared database, shared schema, row-level `organizationId`):**

```
Organization(id, name, slug, status, settings jsonb, createdAt)
OrganizationMember(organizationId, userId, role: OWNER|ADMIN|EDITOR|VIEWER|BILLING, status, invitedBy, createdAt)   -- unique (organizationId, userId)
OrganizationInvite(id, organizationId, email, role, tokenHash, expiresAt, usedAt)
<tenant-owned table>.organizationId uuid NULL   -- NULL = the user's personal space (today's behaviour, unchanged)
```

Personal accounts never need a membership row; a resource with `organizationId IS NULL` follows the existing
owner/visibility rules exactly as today. Platform roles (`USER … SUPER_ADMIN`) and tenant roles are **separate axes**: a
tenant `OWNER` has no platform permission and a platform `ADMIN` is not automatically a member of any tenant (support
access to a tenant is an explicit, time-boxed, audited grant).

**Tenant context.** The tenant is taken from the route (`/orgs/:orgId/…`), never from a body field or a client header
that is trusted by itself. A `TenantGuard` (runs after `JwtAuthGuard`) loads the caller's membership for `:orgId`
(cached like account state, invalidated on membership change) and answers `404` — not `403` — when the caller is not a
member, so tenant ids cannot be probed. The resolved `TenantContext { organizationId, memberRole }` is the only source
of the tenant id for the rest of the request (AsyncLocalStorage).

**Tenant permissions.** `TENANT_ROLE_PERMISSIONS` (shared-contracts, analogous to `ROLE_PERMISSIONS`):

| Permission             | Viewer | Editor | Billing | Admin | Owner |
| ---------------------- | :----: | :----: | :-----: | :---: | :---: |
| `org:content:read`     |   ✔    |   ✔    |         |   ✔   |   ✔   |
| `org:content:write`    |        |   ✔    |         |   ✔   |   ✔   |
| `org:members:manage`   |        |        |         |   ✔   |   ✔   |
| `org:settings:write`   |        |        |         |   ✔   |   ✔   |
| `org:billing:manage`   |        |        |    ✔    |       |   ✔   |
| `org:delete`, transfer |        |        |         |       |   ✔   |

Enforced with a `@RequireTenantPermissions(...)` decorator on the same pattern as `@RequirePermissions`. The last
`OWNER` cannot be removed or demoted (same row-lock technique as the last super admin).

## 4. Isolation — defence in depth (all layers are required)

1. **Service layer:** tenant-owned services receive `TenantContext` explicitly; no service method accepts a raw
   `organizationId` from a controller DTO.
2. **Data-access layer:** a Prisma client extension (`tenantScoped(ctx)`) adds `organizationId = ctx.organizationId` to
   every read/update/delete on tenant-owned models and sets it on create. It **fails closed**: a tenant-owned model queried
   without a context throws. Raw SQL on tenant-owned tables is forbidden outside reviewed repositories (lint rule + the
   existing "all `$queryRaw` are tagged templates" review).
3. **Database layer:** PostgreSQL row-level security on every tenant-owned table:
   `USING (organization_id = current_setting('app.tenant_id')::uuid)`, with `SET LOCAL app.tenant_id` inside the request
   transaction. The application role is **not** the table owner and has no `BYPASSRLS`, so a forgotten filter returns no
   rows instead of another tenant's rows.
4. **Storage:** keys are prefixed `org/<organizationId>/…`; signed URLs are minted only after the membership check and
   cover a single key or a tenant prefix. Per-tenant storage quotas and retention are settings of the organization.
5. **Background jobs:** every job payload carries `organizationId`; processors re-validate that the entity belongs to
   that tenant before acting (the worker never infers the tenant from the user). Queue names stay shared.
6. **WebSockets:** rooms are `tenant:<orgId>:user:<userId>`; joining requires a live membership check, and a membership
   change disconnects the user's sockets for that tenant (the same hook already used for bans).
7. **Audit and settings:** `AuditLog.organizationId` is added so tenant admins can read **their** audit trail only;
   tenant settings (`Organization.settings`) are separate from platform `AppSetting`.
8. **Caching/search:** cache keys and search indexes include the tenant id; no global cache of tenant data without it.

## 5. Rules that must not be broken

- Never trust a tenant id supplied by the client: it is only a _route selector_ that is validated against membership.
- Every tenant-owned resource has `organizationId` (nullable only for the personal space) and an index starting with it.
- Cross-tenant references (e.g. a video of org A shown in a project of org B) are forbidden by foreign keys that include
  the tenant column (composite FK) or by a service-level check with a test.
- Personal-space behaviour must remain untouched: no tenant code path may run for requests without `:orgId`.
- Membership changes invalidate caches and revoke tenant-scoped sockets immediately.

## 6. Test plan (required before any tenant-owned model ships)

A cross-tenant matrix test (`test/tenancy.e2e-spec.ts`) creates two organizations with members of every role and asserts,
for **every** tenant route: a non-member gets `404`; a member of org A can never read, update, delete or list org B's
resources, nor create into org B by sending B's id in a body; viewers cannot write; removed members lose access at once;
jobs with a mismatching `organizationId` are rejected; sockets of tenant A never receive tenant B events; RLS returns zero
rows when the application forgets the filter (a deliberately unscoped query in the test). A route-inventory rule fails the
build when a controller under `/orgs/:orgId` lacks `@RequireTenantPermissions`.

## 7. Migration path

1. Add the tables and the nullable `organizationId` columns (online, no backfill needed: `NULL` = personal).
2. Ship the Prisma extension + RLS policies + `TenantGuard` behind a feature flag with the matrix test green.
3. Add organization CRUD/membership endpoints, then tenant-scoped content endpoints one resource type at a time.
4. Only then expose workspace UI in mobile/admin.

**Status:** design only; nothing in this document is implemented in code, and no security claim in the other documents
depends on it.
