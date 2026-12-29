import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  Param,
  Patch,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Model, Types } from 'mongoose';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { orNotFound } from '../../common/utils/or-not-found';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'date must be in YYYY-MM-DD format';

function assertValidDate(value: string): void {
  // An impossible date such as 2026-13-45 parses to Invalid Date, whose toISOString() throws a RangeError (500).
  const parsed = new Date(`${value}T00:00:00Z`);
  const valid = DATE_REGEX.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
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

  @Prop({ type: String })
  bedTime?: string;

  @Prop({ type: String })
  wakeTime?: string;

  @Prop({ type: Object })
  food?: Record<string, boolean>;

  @Prop({ type: String })
  foodNotes?: string;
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

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME_MESSAGE = 'time must be in HH:mm format';
const FOOD_KEYS = ['breakfast', 'lunch', 'dinner', 'fruitVeg', 'protein'] as const;

class FoodDto {
  @IsOptional()
  @IsBoolean()
  breakfast?: boolean | null;

  @IsOptional()
  @IsBoolean()
  lunch?: boolean | null;

  @IsOptional()
  @IsBoolean()
  dinner?: boolean | null;

  @IsOptional()
  @IsBoolean()
  fruitVeg?: boolean | null;

  @IsOptional()
  @IsBoolean()
  protein?: boolean | null;
}

// PATCH merges: only fields present are written; a field sent as null is removed.
// @IsOptional() lets both undefined and null through the validators.
class PatchHealthLogDto extends UpsertHealthLogDto {
  @IsOptional()
  @Matches(TIME_REGEX, { message: TIME_MESSAGE })
  bedTime?: string | null;

  @IsOptional()
  @Matches(TIME_REGEX, { message: TIME_MESSAGE })
  wakeTime?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => FoodDto)
  food?: FoodDto | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  foodNotes?: string | null;
}

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

/** Hours between bed and wake, crossing midnight when wake <= bed. */
function sleepHoursBetween(bedTime: string, wakeTime: string): number {
  let diff = minutesOf(wakeTime) - minutesOf(bedTime);
  if (diff <= 0) diff += 24 * 60;
  return Math.round((diff / 60) * 100) / 100;
}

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

  async patch(userId: string, date: string, dto: PatchHealthLogDto) {
    assertValidDate(date);
    try {
      return await this.patchOnce(userId, date, dto);
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return this.patchOnce(userId, date, dto);
      throw err;
    }
  }

  private async patchOnce(userId: string, date: string, dto: PatchHealthLogDto) {
    const $set: Record<string, unknown> = {};
    const $unset: Record<string, 1> = {};
    const put = (key: string, value: unknown) => {
      if (value === undefined) return;
      if (value === null) $unset[key] = 1;
      else $set[key] = value;
    };
    for (const field of ['sleepHours', 'steps', 'activeMinutes', 'weightKg', 'mood', 'energy', 'notes', 'bedTime', 'wakeTime', 'foodNotes'] as const) {
      put(field, dto[field]);
    }
    if (dto.food === null) $unset.food = 1;
    else if (dto.food) for (const key of FOOD_KEYS) put(`food.${key}`, dto.food[key]);

    const run = () =>
      this.model
        .findOneAndUpdate(
          { userId, date },
          { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) },
          { upsert: true, new: true, runValidators: true },
        )
        .lean()
        .exec();

    const saved = await run();
    if (saved && (dto.bedTime !== undefined || dto.wakeTime !== undefined) && saved.bedTime && saved.wakeTime) {
      const sleepHours = sleepHoursBetween(saved.bedTime, saved.wakeTime);
      if (saved.sleepHours !== sleepHours) {
        return this.model
          .findOneAndUpdate({ userId, date }, { $set: { sleepHours } }, { new: true })
          .lean()
          .exec();
      }
    }
    return saved;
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

  @Patch(':date')
  patch(@CurrentUser() user: { sub: string }, @Param('date') date: string, @Body() dto: PatchHealthLogDto) {
    return this.service.patch(user.sub, date, dto);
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
