import { Body, Controller, Delete, HttpCode, HttpStatus, Put } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/auth';
import { MeViewDto } from '../../common/presenters';
import { ApiErrorResponse } from '../../common/swagger';
import { UploadIdBodyDto } from './dto/upload.dto';
import { ProfileMediaService } from './profile-media.service';

@ApiTags('Me')
@ApiBearerAuth()
@Controller('me')
export class ProfileMediaController {
  constructor(private readonly profileMedia: ProfileMediaService) {}

  @Put('avatar')
  @ApiOperation({ summary: 'Set the avatar from a completed `AVATAR` upload' })
  @ApiOkResponse({ type: MeViewDto })
  @ApiErrorResponse(404, 'Unknown or foreign upload')
  @ApiErrorResponse(409, '`UPLOAD_NOT_COMPLETE`')
  setAvatar(@CurrentUser('id') userId: string, @Body() dto: UploadIdBodyDto): Promise<MeViewDto> {
    return this.profileMedia.set(userId, 'avatar', dto.uploadId);
  }

  @Delete('avatar')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove the avatar (idempotent)' })
  @ApiNoContentResponse()
  async removeAvatar(@CurrentUser('id') userId: string): Promise<void> {
    await this.profileMedia.remove(userId, 'avatar');
  }

  @Put('cover')
  @ApiOperation({ summary: 'Set the profile cover from a completed `PROFILE_COVER` upload' })
  @ApiOkResponse({ type: MeViewDto })
  @ApiErrorResponse(404, 'Unknown or foreign upload')
  @ApiErrorResponse(409, '`UPLOAD_NOT_COMPLETE`')
  setCover(@CurrentUser('id') userId: string, @Body() dto: UploadIdBodyDto): Promise<MeViewDto> {
    return this.profileMedia.set(userId, 'cover', dto.uploadId);
  }

  @Delete('cover')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove the profile cover (idempotent)' })
  @ApiNoContentResponse()
  async removeCover(@CurrentUser('id') userId: string): Promise<void> {
    await this.profileMedia.remove(userId, 'cover');
  }
}
