# 0004 – Auth token model

**Context.** Mobile clients need long-lived sessions without long-lived bearer tokens; admins need quick revocation.
**Decision.** 15-minute HS256 JWT access tokens + opaque 256-bit refresh tokens stored as SHA-256 hashes, rotated on every use and grouped in families; presenting a rotated token revokes the family. User status/role is re-read (short Redis cache) on every request so bans, suspensions and role changes take effect within seconds. Suspended/banned users can authenticate but only reach a minimal allow-list of routes (read own status, appeal, delete account, log out). Passwords use Argon2id.
**Consequences.** Stolen refresh tokens are detected on reuse; no token blacklist is needed for access tokens. Admin dashboards use a BFF that keeps tokens in encrypted httpOnly cookies.
