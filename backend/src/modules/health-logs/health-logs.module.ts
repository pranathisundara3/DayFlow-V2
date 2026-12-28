import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  Param,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { PartialType } from '@nestjs/mapped-types';
import { IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Model, Types } from 'mongoose';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { orNotFound } from '../../common/utils/or-not-found';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'date must be in YYYY-MM-DD format';

function assertValidDate(value: string): void {
  const valid = DATE_REGEX.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
  if (!valid) throw new BadRequestException(DATE_MESSAGE);
}

@Schema({ timestamps: true, collection: 'health_logs' })
class HealthLog {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ type: String, required: true })
  date!: string;

  @Prop({ type: Number })
  sleepHours?: number;

  @Prop({ type: Number })
  steps?: number;

  @Prop({ type: Number })
  activeMinutes?: number;

  @Prop({ type: Number })
  weightKg?: number;

  @Prop({ type: Number })
  mood?: number;

  @Prop({ type: Number })
  energy?: number;

  @Prop({ type: String })
  notes?: string;
}

const HealthLogSchema = SchemaFactory.createForClass(HealthLog);
HealthLogSchema.index({ userId: 1, date: 1 }, { unique: true });

class CreateHealthLogDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(24)
  sleepHours?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(200000)
  steps?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  activeMinutes?: number;

  @IsOptional()
  @IsNumber()
  @Min(20)
  @Max(500)
  weightKg?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  mood?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  energy?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

// The date comes from the URL, so the body only carries the metrics. PUT is an
// upsert, so every field is optional.
class UpsertHealthLogDto extends PartialType(CreateHealthLogDto) {}

class ListHealthLogsQuery {
  @IsOptional()
  @Matches(DATE_REGEX, { message: DATE_MESSAGE })
  from?: string;

  @IsOptional()
  @Matches(DATE_REGEX, { message: DATE_MESSAGE })
  to?: string;
}

@Injectable()
class HealthLogsService {
  constructor(@InjectModel(HealthLog.name) private readonly model: Model<HealthLog>) {}

  list(userId: string, query: ListHealthLogsQuery) {
    const filter: Record<string, unknown> = { userId };
    if (query.from || query.to) {
      filter.date = {
        ...(query.from ? { $gte: query.from } : {}),
        ...(query.to ? { $lte: query.to } : {}),
      };
    }
    return this.model.find(filter).sort({ date: -1 }).lean().exec();
  }

  async upsert(userId: string, date: string, dto: UpsertHealthLogDto) {
    assertValidDate(date);
    try {
      return await this.upsertOnce(userId, date, dto);
    } catch (err) {
      // Two concurrent first-time upserts can both try to insert; the loser hits the
      // unique index. The document exists now, so a retry takes the update path.
      if ((err as { code?: number }).code === 11000) return this.upsertOnce(userId, date, dto);
      throw err;
    }
  }

  private upsertOnce(userId: string, date: string, dto: UpsertHealthLogDto) {
    // PUT replaces the day's metrics: fields left out of the body are cleared.
    const fields = ['sleepHours', 'steps', 'activeMinutes', 'weightKg', 'mood', 'energy', 'notes'] as const;
    const $set: Record<string, unknown> = {};
    const $unset: Record<string, 1> = {};
    for (const field of fields) {
      if (dto[field] === undefined) $unset[field] = 1;
      else $set[field] = dto[field];
    }
    return this.model
      .findOneAndUpdate(
        { userId, date },
        { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) },
        { upsert: true, new: true, runValidators: true },
      )
      .lean()
      .exec();
  }

  async remove(userId: string, date: string) {
    assertValidDate(date);
    await orNotFound(this.model.findOneAndDelete({ userId, date }).lean().exec(), 'Health log');
    return { success: true };
  }
}

@Controller('health-logs')
@UseGuards(JwtAuthGuard)
class HealthLogsController {
  constructor(private readonly service: HealthLogsService) {}

  @Get()
  list(@CurrentUser() user: { sub: string }, @Query() query: ListHealthLogsQuery) {
    return this.service.list(user.sub, query);
  }

  @Put(':date')
  upsert(@CurrentUser() user: { sub: string }, @Param('date') date: string, @Body() dto: UpsertHealthLogDto) {
    return this.service.upsert(user.sub, date, dto);
  }

  @Delete(':date')
  remove(@CurrentUser() user: { sub: string }, @Param('date') date: string) {
    return this.service.remove(user.sub, date);
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: HealthLog.name, schema: HealthLogSchema }])],
  controllers: [HealthLogsController],
  providers: [HealthLogsService],
})
export class HealthLogsModule {}
