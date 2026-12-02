import { Module, forwardRef } from '@nestjs/common';
import { CollaborationModule } from '../collaboration/collaboration.module';
import { AdminTokenGuard } from '../common/guards/admin-token.guard';
import { ParseJoinCodePipe } from '../common/pipes/parse-join-code.pipe';
import { RateLimitModule } from '../common/rate-limit/rate-limit.module';
import { JoinCodeService } from './join-code.service';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';
import { ViewSessionsController } from './view-sessions.controller';

@Module({
  imports: [forwardRef(() => CollaborationModule), RateLimitModule],
  controllers: [SessionsController, ViewSessionsController],
  providers: [
    SessionsService,
    JoinCodeService,
    ParseJoinCodePipe,
    AdminTokenGuard,
  ],
  exports: [SessionsService],
})
export class SessionsModule {}
