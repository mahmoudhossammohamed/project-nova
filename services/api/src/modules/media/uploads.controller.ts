import { Body, Controller, Delete, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/auth';
import { ApiErrorResponse } from '../../common/swagger';
import { ThrottlePreset } from '../../common/throttling';
import {
  CreateUploadDto,
  UploadCompletedDto,
  UploadIdParamDto,
  UploadTargetDto,
} from './dto/upload.dto';
import { MediaAssetsService } from './media-assets.service';
import { MediaPurpose } from '../../generated/prisma/client';
import { ApiException } from '../../common/errors';

@ApiTags('Uploads')
@ApiBearerAuth()
@Controller('uploads')
export class UploadsController {
  constructor(private readonly assets: MediaAssetsService) {}

  @ThrottlePreset('sensitive')
  @Post()
  @ApiOperation({
    summary: 'Request a direct-to-storage upload',
    description:
      'Validates the purpose-specific MIME allow-list and size limits and returns a signed `PUT` target. ' +
      'Upload the bytes to `url` with the returned `headers`, then call `POST /uploads/:id/complete`. ' +
      'Videos are created with `POST /videos`.',
  })
  @ApiCreatedResponse({ type: UploadTargetDto })
  @ApiErrorResponse(413, '`PAYLOAD_TOO_LARGE` – larger than the configured limit')
  @ApiErrorResponse(415, '`UNSUPPORTED_MEDIA_TYPE` – MIME type not allowed for the purpose')
  async create(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateUploadDto,
  ): Promise<UploadTargetDto> {
    if (dto.purpose === MediaPurpose.VIDEO_SOURCE) {
      throw ApiException.badRequest('Create videos with POST /videos');
    }
    return (await this.assets.createUpload(userId, dto)).target;
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Complete an upload',
    description:
      'HEAD-verifies the object, checks size ≤ declared and sniffs the magic bytes against the declared type. ' +
      'Idempotent.',
  })
  @ApiOkResponse({ type: UploadCompletedDto })
  @ApiErrorResponse(400, '`UPLOAD_INVALID` – size/type/content mismatch (the object is deleted)')
  @ApiErrorResponse(404, 'Unknown or foreign upload')
  @ApiErrorResponse(409, '`UPLOAD_NOT_COMPLETE` – nothing was uploaded to the target yet')
  @ApiErrorResponse(410, '`UPLOAD_EXPIRED`')
  async complete(
    @CurrentUser('id') userId: string,
    @Param() params: UploadIdParamDto,
  ): Promise<UploadCompletedDto> {
    await this.rejectVideoSource(userId, params.id);
    return this.assets.toCompleted(await this.assets.complete(userId, params.id));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Abort / remove an upload that is not in use yet' })
  @ApiNoContentResponse()
  @ApiErrorResponse(404, 'Unknown or foreign upload')
  @ApiErrorResponse(409, 'The upload is already referenced by content')
  async remove(
    @CurrentUser('id') userId: string,
    @Param() params: UploadIdParamDto,
  ): Promise<void> {
    await this.rejectVideoSource(userId, params.id);
    await this.assets.delete(userId, params.id);
  }

  /** Video sources have their own lifecycle (`/videos/:id/upload-complete`, `DELETE /videos/:id`). */
  private async rejectVideoSource(userId: string, uploadId: string): Promise<void> {
    const asset = await this.assets.findOwned(userId, uploadId);
    if (asset.purpose === MediaPurpose.VIDEO_SOURCE) {
      throw ApiException.badRequest('Use the /videos endpoints for video uploads');
    }
  }
}
