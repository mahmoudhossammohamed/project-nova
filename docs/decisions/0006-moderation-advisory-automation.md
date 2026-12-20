# 0006 – Case-based moderation; automation is advisory

**Context.** Reports, rule hits and provider signals must be handled consistently, with accountability and user recourse.
**Decision.** Every moderation target has at most one open `ModerationCase`; reports and automated `AutoFlag`s attach to it and raise its priority. Moderators decide; each decision is an immutable `ModerationAction` plus an `AuditLog` row and a user notice. Users may appeal an action (one appeal per decision, reviewed by a different moderator when possible). Rules (keyword/regex/link-domain) and provider adapters (text, image, video, spam, copyright) only create flags or hold content for review – they never make final removal/ban decisions on their own. Moderators cannot read private chat content.
**Consequences.** Clear audit trail, fewer duplicate reviews, honest positioning of automation. Provider integrations plug in behind interfaces; none is claimed to be reliable.
