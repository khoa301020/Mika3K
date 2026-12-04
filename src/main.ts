import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { setupSwagger } from './api/swagger';

import { AppLoggerService } from './core/logger/logger.service';

// Log instead of crashing silently on stray async errors (Render restarts the
// container on exit, which is costly on the free plan).
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});
// Process state is undefined after an uncaught exception: log and exit so
// Render restarts a clean container.
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
  process.exit(1);
});

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
  });

  // Close Mongo + Discord cleanly on SIGTERM (redeploys)
  app.enableShutdownHooks();

  // Security Headers
  app.use(helmet());

  // Use custom logger globally
  const logger = await app.resolve(AppLoggerService);
  app.useLogger(logger);

  const configService = app.get(ConfigService);
  // Tell our logger where we are conceptually
  logger.setContext('Bootstrap');

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  // CORS
  app.enableCors();

  // Global prefix for REST API controllers
  app.setGlobalPrefix('api', {
    exclude: [], // Necord handles its own routes
  });

  // Swagger
  setupSwagger(app);

  // Start
  const port = configService.get<number>('PORT', 3000);
  await app.listen(port);
  logger.log(`Application running on port ${port}`);
  logger.log(`Swagger docs available at http://localhost:${port}/api/docs`);
}

void bootstrap();
