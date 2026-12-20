# Moderation, enforcement and verification

> Code: `services/api/src/modules/{moderation,admin}`. Decision record:
> [0006](../decisions/0006-moderation-advisory-automation.md). Contract: [API_CONTRACT §3.13](../api/API_CONTRACT.md),
> dashboard shapes: [ADMIN_API_VIEWS](../api/ADMIN_API_VIEWS.md).

**Principle: humans decide.** Rules and providers only _flag_ (and may put content on hold for review). Nothing in this
module removes content, suspends or bans on its own; every sanction is an explicit staff action, recorded in the
immutable `ModerationAction` history and the `AuditLog`.

## Flow

```
user report ──► ModerationCase (one OPEN per target, `activeKey`) ──► resolve (+ optional remove / suspend)
rule/provider ─► AutoFlag (advisory) ────────────────────────────────► notes · assignment · priority
```

- **Intake.** The `/…/:id/report` routes live in the feature modules; they call `REPORTS_PORT`, implemented by
  `ReportsService`. Own content → `400 CANNOT_TARGET_SELF`, repeat → `409 ALREADY_REPORTED`, unknown/invisible target →
  `404`. Reports attach to the target's single open case; a resolved case is never reopened (a new report opens a new
  one).
- **Priority** (`case-priority.ts`, 0‥100): 5 per report (max 8 counted) + 4 per rule-severity point (max 10) + the
  weight of the gravest reason (self-harm 30, violence 25, sexual/hate 20, harassment 15 …).
- **Resolution** (`POST /admin/moderation/cases/:id/resolve`): `{resolution, note, remove?, suspendUntil?}`. Content/user
  status, action rows and audit row are written in one transaction; afterwards `AccountStateService.invalidate`, session
  revocation (suspend/ban) and the **user notice** (`NotificationsPort` + `moderation-notice` mail, best effort).
  _Known limitation:_ `NotificationsService` skips non-ACTIVE recipients, so a suspended/banned user gets the e-mail but
  no in-app item (needs a B3 change to allow MODERATION notifications for restricted users).
- **User side.** `GET /me/moderation` lists decisions about the caller (`{items,nextCursor}`); appeals
  (`POST/GET /me/appeals`): one per decision, within 30 days, for removals, warnings, suspensions and bans. Staff resolve
  with `UPHELD` / `OVERTURNED`; the reviewer must differ from the moderator who took the decision when another eligible
  reviewer exists. `OVERTURNED` restores the content or lifts the suspension/ban (new action row, audit, notice).

## Enforcement rules (`EnforcementService`)

| Rule                | Behaviour                                                                                                                                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Self-targeting      | `400 CANNOT_TARGET_SELF`                                                                                                                                                                             |
| Equal/higher role   | staff can only act on strictly lower roles → `403`                                                                                                                                                   |
| Suspend             | MODERATOR only with a future `until`; indefinite suspension and ban need ADMIN+                                                                                                                      |
| Role change         | SUPER_ADMIN only; the last SUPER_ADMIN cannot be demoted                                                                                                                                             |
| Invalid transitions | e.g. restoring an active user, banning a banned user → `409`                                                                                                                                         |
| Sessions            | suspend/ban/role change revoke refresh tokens and invalidate the cached account state. A restricted user can still log in (to read `/me/moderation` and appeal) but the guard blocks everything else |
| Counters            | moderation never touches `Profile.videosCount` or hashtag counts; those follow publish/delete                                                                                                        |

## Automated screening (advisory)

`ContentScreeningService` is exported for other modules: `screen(target, text)` stores one de-duplicated `AutoFlag` per
matching rule on the target's open case; `HOLD_FOR_REVIEW` moves content to `PENDING_REVIEW`; `BLOCK` can reject input
before saving. Contexts: `CAPTION`, `COMMENT`, `BIO`, `USERNAME`, `PROJECT`. Rule types (`ModerationRule`, CRUD under
`/admin/moderation/rules`): `KEYWORD`, `LINK_DOMAIN`, `REGEX`.

**ReDoS defence** (`rules/safe-regex.ts`, `rules-engine.ts`): patterns ≤ 200 chars; rejected when invalid, using
back-references/look-behind, with > 5 unbounded quantifiers, nested repeats (`(a+)+`) or overlapping repeated
alternations; checked on save and again when rules load (unsafe rules are skipped and logged); input is capped (5000
chars, 2000 for regex) and each regex runs in a `vm` context with a 25 ms timeout.

**Providers** (`providers/moderation-providers.ts`): `TextModerationProvider`, `MediaModerationProvider`,
`SpamProvider`, `CopyrightIntakeProvider`. Only Noop implementations ship; they are injection points for a future vendor
and their output can only flag/hold. There is no ML, no automatic copyright matching and no automatic removal.

## Verified badge

`GET/POST /me/verification` (setting `verification.enabled`; off ⇒ `404 FEATURE_DISABLED`). Body
`{category?, fullName, statement, links[], documentUploadIds[]}`; documents are private uploads claimed through
`MediaAssetsService`. One `PENDING` request per user. Staff: `GET /admin/verification-requests` (documents as signed
URLs), `approve { note? }`, `reject { note }`; approval sets `User.isVerified`; revocation is
`POST /admin/users/:id/revoke-verification`.

## Audit

Every `/admin` mutation writes an `AuditLog` row (`admin.user.suspend`, `admin.video.remove`, `admin.setting.update` …).
A failed reprocess enqueue is audited too.
