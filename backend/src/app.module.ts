import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { ExpensesModule } from './modules/expenses/expenses.module';
import { HabitsModule } from './modules/habits/habits.module';
import { PlannerModule } from './modules/planner/planner.module';
import { NotesModule } from './modules/notes/notes.module';
import { CredentialsModule } from './modules/credentials/credentials.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PushModule } from './modules/push/push.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { HealthModule } from './modules/health/health.module';
import { JournalModule } from './modules/journal/journal.module';
import { StudyModule } from './modules/study/study.module';
import { HealthLogsModule } from './modules/health-logs/health-logs.module';
import { GoalsModule } from './modules/goals/goals.module';
import { AgendaModule } from './modules/agenda/agenda.module';
import { SyncModule } from './modules/sync/sync.module';
import { RagModule } from './modules/rag/rag.module';

const PLACEHOLDER = /replace-with|change-me|changeme|your[-_]|example|xxxx/i;

function validateEnvironment(config: Record<string, unknown>) {
  const required = ['MONGODB_URI', 'JWT_SECRET', 'JWT_REFRESH_SECRET'];
  const missing = required.filter((key) => !config[key]);

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  if (config.NODE_ENV === 'production') {
    const problems: string[] = [];
    const str = (key: string) => (typeof config[key] === 'string' ? (config[key] as string).trim() : '');
    const strong = (key: string, min: number) => {
      const value = str(key);
      if (!value) problems.push(`${key} is required in production`);
      else if (value.length < min) problems.push(`${key} must be at least ${min} characters`);
      else if (PLACEHOLDER.test(value)) problems.push(`${key} looks like a placeholder value`);
    };
    strong('JWT_SECRET', 32);
    strong('JWT_REFRESH_SECRET', 32);
    if (str('JWT_SECRET') && str('JWT_SECRET') === str('JWT_REFRESH_SECRET')) problems.push('JWT_SECRET and JWT_REFRESH_SECRET must be different');
    strong('PASSWORD_ENCRYPTION_KEY', 32);
    strong('CRON_SECRET', 24);

    const frontend = str('FRONTEND_URL');
    if (!frontend) problems.push('FRONTEND_URL is required in production');
    else if (frontend.split(',').some((o) => /localhost|127\.0\.0\.1|\[::1\]/i.test(o) || /replace-with|change-me|changeme/i.test(o))) problems.push('FRONTEND_URL must be the public https origin(s), not localhost or a placeholder');

    if (problems.length > 0) throw new Error(`Invalid production configuration: ${problems.join('; ')}`);
  }

  return config;
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    // Global per-IP limit (generous: the app polls sync every 30 s and offline replay can burst).
    // Auth routes override it with much stricter limits (see common/throttle.ts).
    ThrottlerModule.forRoot({
      throttlers: [{
        name: 'default',
        limit: () => Number(process.env.THROTTLE_LIMIT) > 0 ? Number(process.env.THROTTLE_LIMIT) : 120,
        ttl: () => Number(process.env.THROTTLE_TTL_MS) > 0 ? Number(process.env.THROTTLE_TTL_MS) : 60_000,
      }],
    }),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.getOrThrow<string>('MONGODB_URI'),
        serverSelectionTimeoutMS: Number(config.get<string>('MONGODB_SERVER_SELECTION_TIMEOUT_MS', '5000')),
        connectTimeoutMS: Number(config.get<string>('MONGODB_CONNECT_TIMEOUT_MS', '10000')),
        socketTimeoutMS: Number(config.get<string>('MONGODB_SOCKET_TIMEOUT_MS', '45000')),
        maxPoolSize: Number(config.get<string>('MONGODB_MAX_POOL_SIZE', '10')),
        minPoolSize: Number(config.get<string>('MONGODB_MIN_POOL_SIZE', '0')),
        maxIdleTimeMS: 60000,
        retryWrites: true,
        appName: 'dayflow-backend',
      }),
    }),
    AuthModule,
    UsersModule,
    TasksModule,
    ExpensesModule,
    HabitsModule,
    PlannerModule,
    NotesModule,
    CredentialsModule,
    NotificationsModule,
    PushModule,
    JobsModule,
    HealthModule,
    JournalModule,
    StudyModule,
    HealthLogsModule,
    GoalsModule,
    AgendaModule,
    SyncModule,
    RagModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}