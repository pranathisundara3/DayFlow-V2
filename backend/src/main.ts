import 'reflect-metadata';
import cookieParser from 'cookie-parser';
import { json, urlencoded } from 'express';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

async function bootstrap() {
  // Default body parser is disabled so we can raise the size limit — profile
  // photos are stored as base64 data: URIs directly on the user document.
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  const config = app.get(ConfigService);

  app.use(json({ limit: '5mb' }));
  app.use(urlencoded({ extended: true, limit: '5mb' }));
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

  await app.listen(config.get<number>('PORT', 3001));
}

void bootstrap();