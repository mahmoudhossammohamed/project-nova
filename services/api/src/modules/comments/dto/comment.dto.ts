import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CursorPageQueryDto } from '../../../common/pagination';
import { UserSummaryDto } from '../../../common/presenters';
import { Trim } from '../../../common/validation';

export const COMMENT_MAX_LENGTH = 500;
export const COMMENT_SORTS = ['top', 'new'] as const;
export type CommentSort = (typeof COMMENT_SORTS)[number];

export class CommentListQueryDto extends CursorPageQueryDto {
  @ApiPropertyOptional({
    enum: COMMENT_SORTS,
    default: 'top',
    description: '`top` = most liked first, `new` = newest first',
  })
  @IsOptional()
  @IsIn(COMMENT_SORTS)
  sort: CommentSort = 'top';
}

export class CreateCommentDto {
  @ApiProperty({
    maxLength: COMMENT_MAX_LENGTH,
    description: 'Plain text; `@username` mentions notify',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(COMMENT_MAX_LENGTH)
  body!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Comment to reply to. Replies attach to the top-level comment (max depth 1); replying to a reply sets `replyTo`.',
  })
  @IsOptional()
  @IsUUID()
  parentId?: string;
}

export class CommentViewerDto {
  @ApiProperty() liked!: boolean;
  @ApiProperty() canDelete!: boolean;
}

export class CommentViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) videoId!: string;
  @ApiProperty({ type: UserSummaryDto }) author!: UserSummaryDto;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) parentId!: string | null;
  @ApiProperty({
    nullable: true,
    type: UserSummaryDto,
    description: 'Author of the reply this comment answers (replies to replies only)',
  })
  replyTo!: UserSummaryDto | null;
  @ApiProperty({ description: 'Empty for removed comments (tombstones)' }) body!: string;
  @ApiProperty() likesCount!: number;
  @ApiProperty() repliesCount!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({
    description:
      'Deleted or moderated comment that is kept only because it still has replies (body is empty)',
  })
  isRemoved!: boolean;
  @ApiProperty({ type: CommentViewerDto }) viewer!: CommentViewerDto;
}

export class CommentLikeResultDto {
  @ApiProperty() liked!: boolean;
  @ApiProperty() likesCount!: number;
}
