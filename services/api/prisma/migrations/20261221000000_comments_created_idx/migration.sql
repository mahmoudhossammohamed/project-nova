-- Serves the admin comment list (ORDER BY createdAt DESC, id DESC) without a sequential scan.
CREATE INDEX "comments_createdAt_id_idx" ON "comments"("createdAt" DESC, "id" DESC);
