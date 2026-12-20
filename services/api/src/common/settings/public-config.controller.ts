import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { APP_SETTING_KEYS } from '@nova/shared-contracts';
import { AppConfigService } from '../../config';
import { Public } from '../auth/auth.decorators';
import { AppSettingsService } from './app-settings.service';
import { PublicConfigDto } from './dto/public-config.dto';

@ApiTags('Config')
@Controller('config')
export class PublicConfigController {
  constructor(
    private readonly settings: AppSettingsService,
    private readonly config: AppConfigService,
  ) {}

  @Public()
  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({
    summary: 'Public runtime configuration',
    description:
      'Feature flags, upload limits and the minimum supported app version. Cached for 60 s.',
  })
  @ApiOkResponse({ type: PublicConfigDto })
  async getConfig(): Promise<PublicConfigDto> {
    const s = await this.settings.getAll();
    return {
      appName: this.config.appName,
      features: {
        stories: s[APP_SETTING_KEYS.STORIES_ENABLED] === true,
        verification: s[APP_SETTING_KEYS.VERIFICATION_ENABLED] === true,
        registration: s[APP_SETTING_KEYS.REGISTRATION_OPEN] === true,
      },
      limits: {
        maxVideoSeconds: Number(s[APP_SETTING_KEYS.MAX_VIDEO_SECONDS]),
        maxVideoMb: Number(s[APP_SETTING_KEYS.MAX_VIDEO_MB]),
        maxImageMb: this.config.uploads.maxImageMb,
      },
      minAppVersion: String(s[APP_SETTING_KEYS.MIN_APP_VERSION]),
      links: this.config.links,
      accountDeletionGraceDays: this.config.accountDeletionGraceDays,
    };
  }
}
