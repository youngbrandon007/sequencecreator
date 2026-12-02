import { Module, forwardRef } from '@nestjs/common';
import { RateLimitModule } from '../common/rate-limit/rate-limit.module';
import { CleanupService } from '../persistence/cleanup.service';
import { SessionsModule } from '../sessions/sessions.module';
import { RoomService } from './room.service';
import { YjsConnectionService } from './yjs-connection.service';
import { YjsGateway } from './yjs.gateway';

@Module({
  imports: [forwardRef(() => SessionsModule), RateLimitModule],
  // CleanupService lives here (not PersistenceModule) because it must dispose
  // live rooms, and PersistenceModule cannot depend on collaboration.
  providers: [RoomService, YjsConnectionService, YjsGateway, CleanupService],
  exports: [RoomService],
})
export class CollaborationModule {}
