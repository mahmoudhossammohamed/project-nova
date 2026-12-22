-- Data platform foundations (docs/architecture/DATA_ARCHITECTURE.md):
--  * explicit QUEUED/REJECTED media states + pipeline timestamps (additive, nullable: no table rewrite)
--  * video_feedback: explicit negative feedback ("Not interested")
--  * analytics_events: append-only, idempotent (PK = event id) behavioural event log, no FKs by design
-- Enum values are only added (never removed/renamed) so old API replicas keep working during a rolling
-- deploy. ADD VALUE inside the migration transaction is supported on PostgreSQL >= 12.
-- AlterEnum
ALTER TYPE "ProcessingStatus" ADD VALUE 'QUEUED';
ALTER TYPE "ProcessingStatus" ADD VALUE 'REJECTED';

-- AlterTable
ALTER TABLE "videos" ADD COLUMN     "processingCompletedAt" TIMESTAMP(3),
ADD COLUMN     "processingQueuedAt" TIMESTAMP(3),
ADD COLUMN     "processingStartedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "video_feedback" (
    "userId" UUID NOT NULL,
    "videoId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "video_feedback_pkey" PRIMARY KEY ("userId","videoId")
);

-- CreateTable
CREATE TABLE "analytics_events" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "userId" UUID,
    "sessionId" TEXT,
    "videoId" UUID,
    "platform" TEXT NOT NULL,
    "appVersion" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "properties" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "analytics_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "video_feedback_userId_createdAt_idx" ON "video_feedback"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "video_feedback_videoId_idx" ON "video_feedback"("videoId");

-- CreateIndex
CREATE INDEX "analytics_events_receivedAt_idx" ON "analytics_events"("receivedAt");

-- CreateIndex
CREATE INDEX "analytics_events_type_occurredAt_idx" ON "analytics_events"("type", "occurredAt");

-- CreateIndex
CREATE INDEX "analytics_events_videoId_occurredAt_idx" ON "analytics_events"("videoId", "occurredAt");

-- CreateIndex
CREATE INDEX "analytics_events_userId_idx" ON "analytics_events"("userId");

-- AddForeignKey
ALTER TABLE "video_feedback" ADD CONSTRAINT "video_feedback_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_feedback" ADD CONSTRAINT "video_feedback_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
