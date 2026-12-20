-- Integrity rules Prisma cannot express. Folded into the baseline migration (see docs/architecture/DATABASE.md).

-- Denormalised counters can never go negative (a bug in a decrement path fails loudly instead of showing -1).
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_counters_non_negative"
  CHECK ("followersCount" >= 0 AND "followingCount" >= 0 AND "videosCount" >= 0);
ALTER TABLE "videos" ADD CONSTRAINT "videos_counters_non_negative"
  CHECK ("viewsCount" >= 0 AND "likesCount" >= 0 AND "commentsCount" >= 0 AND "sharesCount" >= 0 AND "savesCount" >= 0);
ALTER TABLE "hashtags" ADD CONSTRAINT "hashtags_videos_count_non_negative" CHECK ("videosCount" >= 0);
ALTER TABLE "comments" ADD CONSTRAINT "comments_counters_non_negative"
  CHECK ("likesCount" >= 0 AND "repliesCount" >= 0);
ALTER TABLE "projects" ADD CONSTRAINT "projects_counters_non_negative"
  CHECK ("likesCount" >= 0 AND "viewsCount" >= 0);
ALTER TABLE "stories" ADD CONSTRAINT "stories_views_count_non_negative" CHECK ("viewsCount" >= 0);
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_unread_non_negative"
  CHECK ("unreadCount" >= 0);
ALTER TABLE "moderation_cases" ADD CONSTRAINT "moderation_cases_reports_count_non_negative"
  CHECK ("reportsCount" >= 0);
