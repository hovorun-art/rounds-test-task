import 'reflect-metadata';
import { NestServiceBootstrap, PinoLogger, ZodConfigLoader } from '@competitor-pulse/service-kit';
import { AppModule } from './app/app.module.js';
import { ServerConfigSchema } from './app/server.config.js';

const logger = new PinoLogger({ level: 'info' });

try {
  const config = new ZodConfigLoader({ env: process.env }).load({ schema: ServerConfigSchema });
  const app = await new NestServiceBootstrap().create({ module: AppModule.register({ config }), logger });
  await app.listen(config.PORT);
  logger.info({ message: 'Server listening', details: { port: config.PORT } });
} catch (error) {
  logger.error({ message: 'Server failed to start', details: { error: String(error) } });
  process.exit(1);
}
