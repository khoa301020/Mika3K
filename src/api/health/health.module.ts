import { Module } from '@nestjs/common';
import { HealthLiveController } from './health-live.controller';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

@Module({
  controllers: [HealthLiveController, HealthController],
  providers: [HealthService],
})
export class HealthModule {}
