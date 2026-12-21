import { ProcessingStatus } from '../../generated/prisma/client';
import { VideoProcessingService } from './video-processing.service';

function setup(status: ProcessingStatus) {
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    video: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ id: 'v1', deletedAt: null, processingStatus: status }),
      updateMany,
    },
  };
  const redis = { client: { eval: jest.fn().mockResolvedValue(10), set: jest.fn() } };
  const events = { emitPublished: jest.fn() };
  const service = new VideoProcessingService(
    prisma as never,
    redis as never,
    events as never,
    { emitServer: jest.fn() } as never,
  );
  return { service, updateMany };
}

describe('VideoProcessingService state machine', () => {
  it('moves QUEUED to PROCESSING on the first progress callback and stamps processingStartedAt', async () => {
    const { service, updateMany } = setup(ProcessingStatus.QUEUED);
    await expect(service.progress('v1', { progress: 10, stage: 'transcode' })).resolves.toBe(
      'applied',
    );
    const args = updateMany.mock.calls[0][0];
    expect(args.where.processingStatus.in).toEqual([
      ProcessingStatus.UPLOADED,
      ProcessingStatus.QUEUED,
    ]);
    expect(args.data.processingStatus).toBe(ProcessingStatus.PROCESSING);
    expect(args.data.processingStartedAt).toBeInstanceOf(Date);
  });

  it('ignores progress for terminal states', async () => {
    const { service, updateMany } = setup(ProcessingStatus.REJECTED);
    await expect(service.progress('v1', { progress: 50, stage: 'transcode' })).resolves.toBe(
      'ignored',
    );
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('marks permanent worker errors as REJECTED and clears the publish request', async () => {
    const { service, updateMany } = setup(ProcessingStatus.PROCESSING);
    await service.result('v1', {
      status: 'FAILED',
      error: 'not a video',
      rejected: true,
      failureReason: 'INVALID_MEDIA',
    });
    const { data } = updateMany.mock.calls[0][0];
    expect(data.processingStatus).toBe(ProcessingStatus.REJECTED);
    expect(data.publishRequested).toBe(false);
    expect(data.processingCompletedAt).toBeInstanceOf(Date);
  });

  it('marks retryable failures as FAILED', async () => {
    const { service, updateMany } = setup(ProcessingStatus.PROCESSING);
    await service.result('v1', { status: 'FAILED', error: 'ffmpeg crashed' });
    expect(updateMany.mock.calls[0][0].data.processingStatus).toBe(ProcessingStatus.FAILED);
  });
});
