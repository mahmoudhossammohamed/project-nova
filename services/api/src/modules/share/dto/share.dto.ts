import { ApiProperty } from '@nestjs/swagger';

export class ShareMetadataDto {
  @ApiProperty({ enum: ['user', 'video', 'project'] }) type!: 'user' | 'video' | 'project';
  @ApiProperty({ format: 'uri' }) url!: string;
  @ApiProperty({ example: 'nova://v/…' }) deepLink!: string;
  @ApiProperty() title!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ nullable: true, type: String, format: 'uri' }) imageUrl!: string | null;
}
