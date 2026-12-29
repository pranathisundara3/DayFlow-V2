import 'reflect-metadata';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { json, urlencoded } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

// Body-parser errors (413 too large, 400 malformed JSON) happen before Nest's pipeline, so the
// global filter never sees them. Answer with the same JSON shape here.
function jsonErrors(parser: RequestHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) =>
    parser(req, res, (err?: unknown) => {
      if (!err) return next();
      const status = (err as { status?: number; statusCode?: number }).status ?? (err as { statusCode?: number }).statusCode ?? 400;
      const message = status === 413 ? 'Payload too large' : status === 400 ? 'Invalid request body' : 'Request error';
      res.status(status).json({ statusCode: status, message, path: req.url, timestamp: new Date().toISOString() });
    });
}

async function bootstrap() {
  // Default body parser is disabled so size limits can be set per route.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  const config = app.get(ConfigService);

  app.disable('x-powered-by');
  // Behind a reverse proxy (Render, Fly, Railway...) set TRUST_PROXY=1 (number of hops) so that
  // rate limiting sees the real client IP instead of the proxy's.
  const trustProxy = config.get<string>('TRUST_PROXY');
  if (trustProxy) app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy === 'true' ? true : trustProxy);

  app.use(helmet());
  // Profile photos are stored as base64 data: URIs on the user document, so only PATCH /api/users/me
  // accepts a large JSON body. A parser mounted first marks the body as parsed; the small default
  // parser below then skips it. Everything else is limited to BODY_LIMIT (default 256kb).
  const largeJson = jsonErrors(json({ limit: config.get<string>('PROFILE_BODY_LIMIT', '5mb') }));
  app.use('/api/users/me', (req: Request, res: Response, next: NextFunction) => (req.method === 'PATCH' ? largeJson(req, res, next) : next()));
  const bodyLimit = config.get<string>('BODY_LIMIT', '256kb');
  app.use(jsonErrors(json({ limit: bodyLimit })));
  app.use(jsonErrors(urlencoded({ extended: true, limit: bodyLimit })));
  app.use(cookieParser());
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new HttpExceptionFilter());
  // FRONTEND_URL may list several origins, comma separated. Outside production, any
  // localhost / 127.0.0.1 / private-network address is accepted too, so the site works
  // however it is opened while developing.
  // The Tauri app's fixed origins (Android/Windows webview and macOS/iOS) are always allowed.
  const tauriOrigins = ['http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost'];
  const allowed = [...config.get<string>('FRONTEND_URL', 'http://localhost:9002').split(',').map((o) => o.trim()), ...tauriOrigins];
  const devOrigin = /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/;
  const isProduction = config.get<string>('NODE_ENV') === 'production';
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => callback(null, !origin || allowed.includes(origin) || (!isProduction && devOrigin.test(origin))),
    credentials: true,
    allowedHeaders: ['authorization', 'content-type', 'x-client', 'x-refresh-token'],
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  // Close the HTTP server and the Mongo connection cleanly on SIGTERM/SIGINT (host redeploys).
  app.enableShutdownHooks();

  await app.listen(config.get<number>('PORT', 3001));
}

void bootstrap();
