import { ApiProperty } from '@nestjs/swagger';
import { UserSummaryDto } from '../../../common/presenters';

export class FollowStatusDto {
  @ApiProperty({
    enum: ['FOLLOWING', 'REQUESTED'],
    description: '`REQUESTED` when the target account is private and the request is pending',
  })
  status!: 'FOLLOWING' | 'REQUESTED';
}

export class FollowRequestViewDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: UserSummaryDto }) requester!: UserSummaryDto;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}
