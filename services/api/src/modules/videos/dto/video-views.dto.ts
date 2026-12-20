import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ModerationStatus, ProcessingStatus, Visibility } from '../../../generated/prisma/client';
import { UserSummaryDto } from '../../../common/presenters';

export class CategoryViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ description: 'Localised with `Accept-Language`' }) name!: string;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uri' }) iconUrl!: string | null;
}

export class HashtagViewDto {
  @ApiProperty({ example: 'flutter', description: 'Lowercase, without `#`' }) tag!: string;
  @ApiProperty() videosCount!: number;
}

export class VideoSoundDto {
  @ApiProperty({ nullable: true, type: String }) title!: string | null;
  @ApiProperty({ nullable: true, type: String }) artist!: string | null;
  @ApiProperty({ description: 'No third-party sound metadata ⇒ the video carries its own audio' })
  isOriginal!: boolean;
}

export class VideoPlaybackDto {
  @ApiProperty({ nullable: true, type: String, format: 'uri' }) hlsUrl!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uri' }) mp4Url!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uri' }) thumbnailUrl!: string | null;
  @ApiProperty({ nullable: true, type: Number }) durationMs!: number | null;
  @ApiProperty({ nullable: true, type: Number }) width!: number | null;
  @ApiProperty({ nullable: true, type: Number }) height!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'width / height' })
  aspectRatio!: number | null;
}

export class VideoStatsDto {
  @ApiProperty() views!: number;
  @ApiProperty() likes!: number;
  @ApiProperty() comments!: number;
  @ApiProperty() shares!: number;
  @ApiProperty() saves!: number;
}

export class VideoViewerDto {
  @ApiProperty() liked!: boolean;
  @ApiProperty() saved!: boolean;
  @ApiProperty() isFollowingAuthor!: boolean;
  @ApiProperty() isOwner!: boolean;
}

export class VideoViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: UserSummaryDto }) author!: UserSummaryDto;
  @ApiProperty() caption!: string;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ type: [String] }) hashtags!: string[];
  @ApiProperty({ type: CategoryViewDto, nullable: true }) category!: CategoryViewDto | null;
  @ApiProperty({ enum: Visibility }) visibility!: Visibility;
  @ApiProperty() allowComments!: boolean;
  @ApiProperty({ type: VideoSoundDto }) sound!: VideoSoundDto;
  @ApiProperty({ type: VideoPlaybackDto }) playback!: VideoPlaybackDto;
  @ApiProperty({ type: VideoStatsDto }) stats!: VideoStatsDto;
  @ApiProperty({ type: VideoViewerDto }) viewer!: VideoViewerDto;
  @ApiProperty() isPublished!: boolean;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) publishedAt!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiPropertyOptional({ enum: ProcessingStatus, description: 'Owner/admin only' })
  processingStatus?: ProcessingStatus;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Owner/admin only' })
  processingError?: string | null;
  @ApiPropertyOptional({ enum: ModerationStatus, description: 'Owner/admin only' })
  moderationStatus?: ModerationStatus;
}
