import { Module } from '@nestjs/common';
import { CollaborationModule } from '../collaboration/collaboration.module';
import { HealthController } from './health.controller';

@Module({
  imports: [CollaborationModule],
  controllers: [HealthController],
})
export class HealthModule {}
