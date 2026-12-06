import {
  DynamicModule,
  Injectable,
  Logger,
  Module,
  OnModuleInit,
} from '@nestjs/common';
import { Composer, Context } from 'grammy';
import { TelegramService } from '../../core/telegram';
import { AppHttpModule } from '../../shared/http';
import { PREVIEW_NOOP_CALLBACK } from '../delivery-tracker/notifiers/telegram.notifier';
import { AdminAuthService } from './admin-auth.service';
import {
  ADMIN_PREVIEW_CONFIG,
  readAdminPreviewConfig,
} from './admin-preview.config';
import { AdminPreviewController } from './admin-preview.controller';
import { AdminPreviewRegistry } from './admin-preview.registry';
import { AdminPreviewService } from './admin-preview.service';

/** Buttons on preview messages only answer "preview". */
@Injectable()
class PreviewButtons implements OnModuleInit {
  constructor(private readonly telegram: TelegramService) {}

  onModuleInit(): void {
    if (!this.telegram.enabled) return;
    const c = new Composer<Context>();
    c.callbackQuery(PREVIEW_NOOP_CALLBACK, (ctx) =>
      ctx.answerCallbackQuery({ text: 'Preview: nút này không làm gì.' }),
    );
    this.telegram.use(c);
  }
}

/**
 * Owner-only dashboard at /api/admin for previewing what the bots send.
 * Without ADMIN_DASHBOARD_ENABLED=true (and its other env) nothing is
 * registered: no route, no registry, no scenarios.
 */
@Module({})
export class AdminPreviewModule {
  static register(env: NodeJS.ProcessEnv = process.env): DynamicModule {
    const result = readAdminPreviewConfig(env);
    if ('disabled' in result) {
      if (env.ADMIN_DASHBOARD_ENABLED === 'true') {
        new Logger('AdminPreview').warn(
          `Admin dashboard stays off: ${result.disabled}`,
        );
      }
      return { module: AdminPreviewModule };
    }
    new Logger('AdminPreview').log(
      `Admin dashboard on at /api/admin (env: ${result.config.envLabel})`,
    );
    return {
      module: AdminPreviewModule,
      global: true,
      imports: [AppHttpModule],
      controllers: [AdminPreviewController],
      providers: [
        { provide: ADMIN_PREVIEW_CONFIG, useValue: result.config },
        AdminPreviewRegistry,
        AdminAuthService,
        AdminPreviewService,
        PreviewButtons,
      ],
      exports: [AdminPreviewRegistry],
    };
  }
}
