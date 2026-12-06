import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  // Bot
  BOT_ENV: Joi.string()
    .valid('development', 'production')
    .default('development'),
  BOT_PREFIX: Joi.string().default('!'),
  BOT_TOKEN: Joi.string().required(),
  CLIENT_ID: Joi.string().required(),
  OWNER_ID: Joi.string().required(),
  LOG_CHANNEL_ID: Joi.string().required(),

  // Telegram (optional: the Telegram bot is off without a token)
  TELEGRAM_BOT_TOKEN: Joi.string().optional(),
  // Same token under the name used on Northflank; either one enables the bot
  TELEGRAM_BOT_API: Joi.string().optional(),
  // Telegram user id of the bot owner, who approves other users (stored in MongoDB)
  TELEGRAM_OWNER_ID: Joi.string().optional().allow(''),

  // MongoDB
  MONGO_URI: Joi.string().required(),
  MONGO_URI_BA: Joi.string().required(),

  // MAL
  MAL_CLIENT_ID: Joi.string().required(),

  // SauceNAO
  SAUCENAO_API_KEY: Joi.string().required(),

  // Currency
  CURRENCY_CONVERTER_API_KEY: Joi.string().required(),

  // NHentai (API v2). Optional key from nhentai account settings;
  // it only raises the per-IP rate limits.
  NHENTAI_API_KEY: Joi.string().optional(),

  // Blue Archive: run the full SchaleDB sync once the bot is ready
  // (ba.cron still syncs on schedule when this is false)
  BA_SYNC_ON_STARTUP: Joi.boolean().default(true),

  // System
  SYSTEM_SECRET_TOKEN: Joi.string().optional().default(''),

  // API
  PORT: Joi.number().default(3000),
  JWT_SECRET: Joi.string().required(),
  // Encrypts stored HoYoLAB cookies; falls back to JWT_SECRET when empty.
  HOYOLAB_COOKIE_KEY: Joi.string().optional().allow(''),
  JWT_REFRESH_SECRET: Joi.string().optional().default(''),
  DISCORD_CLIENT_SECRET: Joi.string().optional().default(''),
  DISCORD_CALLBACK_URL: Joi.string()
    .optional()
    .default('http://localhost:3000/api/auth/discord/callback'),
});
