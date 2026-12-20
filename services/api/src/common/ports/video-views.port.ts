/** Injection token of the video view-model presenter (bound by the `videos` module). */
export const VIDEO_VIEWS_PORT = Symbol('VIDEO_VIEWS_PORT');

/** Opaque `VideoView` (contract §2) – this module family only passes it through. */
export interface VideoViewModel {
  id: string;
}

/**
 * Builds `VideoView`s for already authorised video ids. Callers decide **which** videos the viewer may
 * see (with `VisibilityService`); the presenter only renders them. The result keeps the order of `ids`,
 * skips unknown ids and resolves authors, categories, counters and `viewer` flags in batches.
 */
export interface VideoViewsPort {
  viewsByIds(ids: string[], viewerId: string | null): Promise<VideoViewModel[]>;
}
