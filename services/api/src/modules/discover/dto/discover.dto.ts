import { ApiProperty } from '@nestjs/swagger';
import { UserSummaryDto } from '../../../common/presenters';
import { CategoryViewDto, HashtagViewDto, VideoViewDto } from '../../videos/dto/video-views.dto';

export class DiscoverOverviewDto {
  @ApiProperty({ type: [CategoryViewDto] }) categories!: CategoryViewDto[];
  @ApiProperty({ type: [HashtagViewDto] }) trendingHashtags!: HashtagViewDto[];
  @ApiProperty({ type: [VideoViewDto] }) trendingVideos!: VideoViewDto[];
  @ApiProperty({ type: [UserSummaryDto] }) popularCreators!: UserSummaryDto[];
}
