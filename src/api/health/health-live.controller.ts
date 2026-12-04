import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

/**
 * Public liveness probe for the Render health check and the keep-alive
 * workflow. Kept separate from HealthController, whose class-level
 * JwtAuthGuard would otherwise apply. Returns no internal details.
 */
@ApiTags('Health')
@Controller('health')
export class HealthLiveController {
  @Get('live')
  @ApiOperation({ summary: 'Liveness probe (public)' })
  @ApiResponse({ status: 200, description: 'The HTTP server is up' })
  live() {
    return { status: 'ok', uptimeSeconds: Math.floor(process.uptime()) };
  }
}
