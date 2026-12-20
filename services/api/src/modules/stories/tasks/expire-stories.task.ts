import { Injectable } from '@nestjs/common';
import { JOBS } from '@nova/shared-contracts';
import { MaintenanceTask, type MaintenanceTaskHandler } from '../../../common/maintenance';
import { StoriesService } from '../stories.service';

/** `expire-stories`: deletes stories past their 24 h expiry together with their stored objects. */
@Injectable()
@MaintenanceTask({ job: JOBS.EXPIRE_STORIES })
export class ExpireStoriesTask implements MaintenanceTaskHandler {
  constructor(private readonly stories: StoriesService) {}

  async run(): Promise<{ deleted: number }> {
    return { deleted: await this.stories.expire() };
  }
}
