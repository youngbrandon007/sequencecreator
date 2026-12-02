import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ParseJoinCodePipe } from '../common/pipes/parse-join-code.pipe';
import {
  RateLimit,
  RateLimitGuard,
} from '../common/rate-limit/rate-limit.guard';
import { SessionsService } from './sessions.service';

@Controller('api/view')
@UseGuards(RateLimitGuard)
export class ViewSessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Get(':viewCode')
  @RateLimit('lookup')
  findOne(@Param('viewCode', ParseJoinCodePipe) viewCode: string) {
    return this.sessions.findView(viewCode);
  }
}
