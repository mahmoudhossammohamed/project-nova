import { Injectable, Logger } from '@nestjs/common';

export interface VideoPublishedEvent {
  videoId: string;
  authorId: string;
  /** `manual` = the owner called `/publish`; `auto` = published when processing finished (`publish: true`). */
  trigger: 'manual' | 'auto';
  publishedAt: Date;
}

export type VideoPublishedHandler = (event: VideoPublishedEvent) => void | Promise<void>;

/**
 * Tiny in-process hook point for lifecycle events of videos. Other modules (notifications to followers,
 * search indexing, analytics …) inject it and call `onPublished(handler)` in `onModuleInit`.
 * Handlers run after the transaction committed, never block or fail the request (errors are logged).
 */
@Injectable()
export class VideoEventsService {
  private readonly logger = new Logger(VideoEventsService.name);
  private readonly publishedHandlers: VideoPublishedHandler[] = [];

  onPublished(handler: VideoPublishedHandler): void {
    this.publishedHandlers.push(handler);
  }

  emitPublished(event: VideoPublishedEvent): void {
    for (const handler of this.publishedHandlers) {
      Promise.resolve()
        .then(() => handler(event))
        .catch((err: unknown) => {
          this.logger.warn(`video.published handler failed for ${event.videoId}: ${String(err)}`);
        });
    }
  }
}
