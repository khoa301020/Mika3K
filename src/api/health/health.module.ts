import { Module } from '@nestjs/common';
import { HealthLiveController } from './health-live.controller';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { DeliveryTrackerModule } from '../../features/delivery-tracker/delivery-tracker.module';

@Module({
  imports: [DeliveryTrackerModule],
  controllers: [HealthLiveController, HealthController],
  providers: [HealthService],
})
export class HealthModule {}
