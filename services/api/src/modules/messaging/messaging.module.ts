import { Module } from '@nestjs/common';
import { FeaturePortsModule } from '../../common/ports';
import { MediaModule } from '../media/media.module';
import { ProjectsModule } from '../projects/projects.module';
import { ConversationsService } from './conversations.service';
import { MessagePresenter } from './message.presenter';
import { MessagesService } from './messages.service';
import { MessagingController } from './messaging.controller';
import { RealtimeGateway } from './realtime.gateway';

/** Conversations (REST §3.7) and the `/realtime` Socket.IO gateway (§4). */
@Module({
  imports: [FeaturePortsModule, MediaModule, ProjectsModule],
  controllers: [MessagingController],
  providers: [ConversationsService, MessagesService, MessagePresenter, RealtimeGateway],
  exports: [ConversationsService, MessagesService],
})
export class MessagingModule {}
