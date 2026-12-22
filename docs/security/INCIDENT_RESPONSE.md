# Incident response

## 1. Roles and contacts

| Role                    | Responsibility                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------- |
| Incident commander (IC) | owns the timeline and decisions; the on-call engineer until someone senior takes over |
| Operations              | contains and recovers (rotate keys, revoke sessions, restore)                         |
| Communications          | user and regulator notices, status page                                               |
| Data-protection contact | decides on personal-data breach notification (72 h for GDPR)                          |

Publish the security reporting channel (`SECURITY.md`, `/.well-known/security.txt`) and keep an out-of-band contact list
(phone numbers) outside the platform that might be down.

## 2. Severity

| Sev | Definition                                                                         | Response                     |
| --- | ---------------------------------------------------------------------------------- | ---------------------------- |
| 1   | confirmed compromise of keys, staff accounts, or personal data at scale            | immediate, all hands, notify |
| 2   | active attack in progress without confirmed data loss (token theft, stuffing wave) | within 1 h                   |
| 3   | suspicious signals, single-account compromise, blocked malware                     | same business day            |

## 3. Detection (what raises the alarm)

| Signal                                                                                                                                                                      | Where                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `nova_security_events_total{event=…}` (refresh reuse, login failures, lock-outs, MFA failures/lock-outs, suspicious logins, OTP failures, OAuth failures, malware detected) | Prometheus alert rules `nova-security` (`infrastructure/monitoring/prometheus/alerts.yml`) |
| `warn` log lines from the `Security` logger (high-severity events only, no secrets)                                                                                         | log collector                                                                              |
| Audit log: `auth.*`, `security.*`, `admin.*`, `verification.*` actions                                                                                                      | admin dashboard (`audit:read`) or SQL on `audit_logs`                                      |
| User reports ("I did not sign in"), e-mail alerts users received                                                                                                            | support                                                                                    |
| 429 ratio, 5xx ratio                                                                                                                                                        | existing availability alerts                                                               |

## 4. Containment capabilities (what the platform gives you)

| Need                         | Capability                                                                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sign one user out everywhere | `POST /admin/users/:id/revoke-sessions` (`users:suspend`, rank-checked, audited) or the user's own `logout-all`                                                                            |
| Freeze an account            | `suspend` / `ban` (sessions revoked) or `restrict` (read-only, sessions kept)                                                                                                              |
| Sign everyone out            | rotate `JWT_ACCESS_SECRET` **without** a previous key (all access tokens die at once) and revoke refresh tokens: `UPDATE refresh_tokens SET "revokedAt" = now() WHERE "revokedAt" IS NULL` |
| Remove malicious content     | `content:remove` actions; storage keys deleted by the purge                                                                                                                                |
| Stop abuse of a feature      | feature flags (`settings:write`): stories, verification, registration (`registration.open`)                                                                                                |
| Stop SMS abuse               | unset `SMS_PROVIDER` (feature off) and redeploy                                                                                                                                            |
| Block a provider             | remove its client ids (`OAUTH_*`) and redeploy                                                                                                                                             |
| Disable staff access         | change the role (`users:role`, super admin) – sessions are revoked immediately                                                                                                             |
| Evidence                     | `audit_logs` (append-only), `moderation_actions`, logs, DB backups                                                                                                                         |

## 5. Playbooks

### 5.1 Refresh-token theft / reuse alerts (`NovaRefreshTokenReuse`)

1. Query: `SELECT actorId, count(*), min("createdAt") FROM audit_logs WHERE action='auth.refresh_token_reuse' AND "createdAt" > now() - interval '1 hour' GROUP BY actorId`.
2. A single user → their session was already revoked by the reuse detection; ask them to change their password and enable MFA; review their `auth.login` / `auth.suspicious_login` events and IPs.
3. Many users at once → suspect a client bug (a mobile release that refreshes in parallel) **or** a leaked database/Redis snapshot. Check recent releases first; if none, escalate to Sev 1 (§5.4).

### 5.2 Credential stuffing (`NovaLoginFailureSpike`, `NovaLoginLockoutsHigh`)

1. Identify top source IPs/ASNs from `auth.login_failed` (`ipAddress`) and block them at the proxy/WAF.
2. Lock-outs already protect single accounts; for victims with successful `auth.login` after failures, force a password reset (`revoke-sessions` + `forgot-password`), recommend MFA.
3. Temporarily lower `THROTTLE_AUTH_LIMIT`; consider requiring `AUTH_REQUIRE_VERIFIED_EMAIL`.

### 5.3 Staff account compromise

1. Change the role to `USER` (super admin) – every session is revoked at once; if the super admin is the victim, use the database (`UPDATE users SET role='USER'` + `refresh_tokens` revoke) and invalidate Redis keys `auth:state:<id>`.
2. Export `audit_logs` for the actor (`admin.*`, `settings.*`), revert harmful actions (restore content/users, reset settings), notify affected users.
3. Rotate secrets the person could access; re-enrol MFA for the replacement account.

### 5.4 Key or secret leak (JWT, encryption, signing, provider keys)

1. **JWT key:** emergency rotation (§4 “Sign everyone out”). **Media signing / internal token / admin session:** rotate and redeploy.
2. **Encryption key:** if only the key leaked (no database copy) generate `k2`, prepend, re-encrypt rows (`rotate()`), drop `k1`. If key **and** data leaked, treat MFA secrets as compromised: delete all `user_mfa` rows (users re-enrol; staff are forced by `STAFF_REQUIRE_MFA`), and treat phone numbers as exposed (breach notification).
3. **Provider keys:** revoke at the provider, issue new, redeploy; check provider logs for misuse (SMS spend).
4. Find the leak path (CI logs, commits, images), purge from history, add a secret-scan pattern.

### 5.5 Personal-data breach

1. Contain (above), preserve evidence (DB snapshot, logs, audit export) before changing state where possible.
2. Scope: which data classes (see `DATA_PROTECTION.md`), how many users, since when. Tokens/codes/passwords are hashed – state that precisely.
3. Data-protection contact decides on notification: regulator within 72 h when risk to individuals is likely; users when risk is high. Use `moderation-notice` / mail templates for user notices; force password resets and MFA enrolment where credentials may be exposed.
4. Post-incident: timeline, root cause, corrective actions, update the threat model.

### 5.6 Malware or abusive uploads (`NovaMalwareDetected`)

1. The upload is already rejected and deleted; the audit entry (`security.malware_detected`) names uploader and purpose.
2. Repeat offenders: `restrict` or `suspend` the account; check other uploads of the same account; if a scanner bypass is suspected, check `clamav` health and signature age.
3. If ClamAV is down, uploads fail closed (503) – restore the service rather than disabling the scan.

### 5.7 SMS pumping / OTP abuse (`NovaOtpAbuse`)

1. Check provider spend and destination countries; enable provider geo-permissions.
2. Unset `SMS_PROVIDER` to switch phone verification off while investigating; restrict the accounts requesting codes.

## 6. After the incident

Write a blameless post-mortem within five working days (timeline, impact, detection gap, what worked, actions with owners),
update runbooks/alerts/tests so the same failure is caught earlier, and record the date in the security test report.
Rehearse the runbook at least once a year (tabletop).
