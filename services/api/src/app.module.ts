import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ActivityModule } from './common/activity';
import { AuthCoreModule, JwtAuthGuard, PermissionsGuard } from './common/auth';
import { AuditModule } from './common/audit';
import { CryptoModule } from './common/crypto';
import { MalwareModule } from './common/malware';
import { SecurityModule } from './common/security';
import { SmsModule } from './common/sms';
import { AllExceptionsFilter, createValidationPipe } from './common/errors';
import { HealthModule } from './common/health/health.module';
import { LoggingModule } from './common/logging/logging.module';
import { MailModule } from './common/mail';
import { MaintenanceModule } from './common/maintenance';
import { MetricsModule } from './common/metrics';
import { StorageModule } from './common/media';
import { PresentersModule } from './common/presenters';
import { PrivacyModule } from './common/privacy';
import { QueuesModule } from './common/queues';
import { RealtimeModule } from './common/realtime';
import { RedisModule } from './common/redis';
import { FeatureFlagGuard, SettingsModule } from './common/settings';
import { TelemetryModule } from './common/telemetry';
import { AppThrottlerGuard, ThrottlingModule } from './common/throttling';
import { ConfigModule } from './config';
import { DatabaseModule } from './database';
import { AdminModule } from './modules/admin/admin.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { CommentsModule } from './modules/comments/comments.module';
import { DiscoverModule } from './modules/discover/discover.module';
import { EventsModule } from './modules/events/events.module';
import { FeedModule } from './modules/feed/feed.module';
import { InternalModule } from './modules/internal/internal.module';
import { MediaModule } from './modules/media/media.module';
import { MessagingModule } from './modules/messaging/messaging.module';
import { ModerationModule } from './modules/moderation/moderation.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ProfilesModule } from './modules/profiles/profiles.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { SearchModule } from './modules/search/search.module';
import { ShareModule } from './modules/share/share.module';
import { SocialModule } from './modules/social/social.module';
import { StoriesModule } from './modules/stories/stories.module';
import { VideosModule } from './modules/videos/videos.module';

@Module({
  imports: [
    // infrastructure (all global)
    ConfigModule,
    LoggingModule,
    TelemetryModule,
    DatabaseModule,
    RedisModule,
    QueuesModule,
    RealtimeModule,
    ThrottlingModule,
    AuthCoreModule,
    CryptoModule,
    MalwareModule,
    SecurityModule,
    SmsModule,
    SettingsModule,
    StorageModule,
    PrivacyModule,
    AuditModule,
    ActivityModule,
    PresentersModule,
    MailModule,
    MaintenanceModule,
    HealthModule,
    MetricsModule,
    AuthModule,
    UsersModule,
    // feature modules (the next wave fills the empty ones)
    VideosModule,
    FeedModule,
    SocialModule,
    CommentsModule,
    ProfilesModule,
    ProjectsModule,
    MessagingModule,
    NotificationsModule,
    SearchModule,
    StoriesModule,
    ShareModule,
    ModerationModule,
    AdminModule,
    AnalyticsModule,
    EventsModule,
    MediaModule,
    CategoriesModule,
    DiscoverModule,
    InternalModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    // Order matters: feature flag → authentication → rate limit (keyed by user) → permissions.
    { provide: APP_GUARD, useClass: FeatureFlagGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}
