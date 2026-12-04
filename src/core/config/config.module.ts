import { Module } from '@nestjs/common';
import { ConfigModule as NestConfigModule } from '@nestjs/config';
import { envValidationSchema } from './env.schema';

@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      validationSchema: envValidationSchema,
      // @nestjs/config 12 validates through Standard Schema; Joi options go
      // in libraryOptions (allowUnknown stays true by default).
      validationOptions: {
        libraryOptions: { abortEarly: true },
      },
    }),
  ],
})
export class AppConfigModule {}
