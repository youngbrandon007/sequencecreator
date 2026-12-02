import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AdminTokenGuard } from '../common/guards/admin-token.guard';
import { ParseJoinCodePipe } from '../common/pipes/parse-join-code.pipe';
import {
  RateLimit,
  RateLimitGuard,
} from '../common/rate-limit/rate-limit.guard';
import { CreateSessionDto } from './dto/create-session.dto';
import { UpdateSessionDto } from './dto/update-session.dto';
import { SessionsService } from './sessions.service';

@Controller('api/sessions')
@UseGuards(RateLimitGuard)
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RateLimit('create')
  create(@Body() dto: CreateSessionDto) {
    return this.sessions.create(dto);
  }

  @Get(':code')
  @RateLimit('lookup')
  findOne(@Param('code', ParseJoinCodePipe) code: string) {
    return this.sessions.findOne(code);
  }

  @Patch(':code')
  @RateLimit('lookup')
  update(
    @Param('code', ParseJoinCodePipe) code: string,
    @Body() dto: UpdateSessionDto,
  ) {
    return this.sessions.update(code, dto);
  }

  @Delete(':code')
  @HttpCode(204)
  @RateLimit('lookup')
  // Runs after the class-level rate limit, so token guessing is throttled.
  @UseGuards(AdminTokenGuard)
  async remove(@Param('code', ParseJoinCodePipe) code: string): Promise<void> {
    await this.sessions.remove(code);
  }
}
