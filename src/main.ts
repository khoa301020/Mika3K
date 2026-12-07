import { createServer, Server } from 'node:http';
import { NestFactory } from '@nestjs/core';
import { Client } from 'discord.js';
import { ValidationPipe } from '@nestjs/common';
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

// Nest binds the port only after every bootstrap hook (incl. the Discord
// login) finishes, which can exceed Render's port-scan timeout on 0.1 CPU.
// Hold the port with a placeholder server until Nest is ready to listen.
function startPlaceholder(port: number): Server {
  return createServer((req, res) => {
    const live = req.url?.startsWith('/api/health/live');
    res.writeHead(live ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: live ? 'starting' : 'unavailable' }));
  }).listen(port, '0.0.0.0');
}

// Boot milestones go straight to stdout: Nest buffers its own logs until
// bootstrap finishes, so a hang would otherwise leave no trace.
const bootStart = Date.now();
const mark = (step: string) =>
  console.log(
    `[boot +${Math.round((Date.now() - bootStart) / 1000)}s] ${step}`,
  );

async function bootstrap() {
  const port = Number(process.env.PORT ?? 3000);
  const placeholder = startPlaceholder(port);

  mark(`placeholder listening on ${port}; creating Nest app (modules, Mongo)`);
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
  mark('Nest app created; running bootstrap hooks (Discord login)');
  // Surface REST 429s (shared host IPs on Render get throttled by Discord).
  app
    .get(Client)
    .rest.on('rateLimited', (info) =>
      mark(`discord rate limited: ${JSON.stringify(info)}`),
    );
  // MikaTest (Render): Discord login from the shared host IP can hang for
  // many minutes, holding app.init() (so the real server never starts and
  // the buffered logs never print). There, log in in the background; prod
  // keeps waiting for Discord as before.
  if (process.env.ADMIN_DASHBOARD_ENV?.trim().toLowerCase() === 'test') {
    const client = app.get(Client);
    const login = client.login.bind(client);
    client.login = (token?: string) => {
      const started = Date.now();
      login(token).then(
        () =>
          mark(
            `discord login done after ${Math.round((Date.now() - started) / 1000)}s`,
          ),
        (err: unknown) => mark(`discord login failed: ${String(err)}`),
      );
      return Promise.resolve(token ?? '');
    };
    // Show where the login stalls (gateway URL fetch, identify, ready).
    client.on('debug', (msg) => {
      if (!/heartbeat/i.test(msg)) mark(`discord: ${msg.slice(0, 300)}`);
    });
    client.rest.on('response', (req, res) => {
      if (res.status >= 400)
        mark(`discord REST ${req.method} ${req.path} → ${res.status}`);
    });
    mark('test env: Discord login runs in the background');
  }
  await app.init();
  mark('bootstrap hooks done; handing port to Nest');
  await new Promise<void>((resolve) => placeholder.close(() => resolve()));
  placeholder.closeAllConnections();
  await app.listen(port);
  logger.log(`Application running on port ${port}`);
  logger.log(`Swagger docs available at http://localhost:${port}/api/docs`);
}

void bootstrap();
