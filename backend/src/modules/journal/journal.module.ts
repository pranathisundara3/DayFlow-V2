import { BadRequestException, Body, Controller, Delete, Get, Injectable, Module, Param, Put, UseGuards } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Model, Types } from 'mongoose';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { orNotFound } from '../../common/utils/or-not-found';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function assertValidDate(date: string): void {
  const valid = DATE_REGEX.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date);
  if (!valid) {
    throw new BadRequestException('date must be a valid YYYY-MM-DD string');
  }
}

@Schema({ timestamps: true, collection: 'journal_entries' })
class JournalEntry {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, match: DATE_REGEX })
  date!: string;

  @Prop({ min: 1, max: 5 })
  mood?: number;

  @Prop({ maxlength: 150 })
  title?: string;

  @Prop({ required: true, maxlength: 10000 })
  text!: string;

  @Prop({ type: [String], default: [] })
  gratitude!: string[];
}

const JournalEntrySchema = SchemaFactory.createForClass(JournalEntry);
JournalEntrySchema.index({ userId: 1, date: 1 }, { unique: true });

class UpsertJournalDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  mood?: number;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  title?: string;

  @IsString()
  @Matches(/\S/, { message: 'text must not be empty' })
  @MaxLength(10000)
  text!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  gratitude?: string[];
}

@Injectable()
class JournalService {
  constructor(@InjectModel(JournalEntry.name) private readonly model: Model<JournalEntry>) {}

  list(userId: string) {
    return this.model.find({ userId }).sort({ date: -1 }).lean().exec();
  }

  async upsert(userId: string, date: string, dto: UpsertJournalDto) {
    const update: Record<string, unknown> = {
      $set: { text: dto.text, gratitude: dto.gratitude ?? [] },
      $setOnInsert: { userId, date },
    };
    const unset: Record<string, 1> = {};
    if (dto.mood === undefined) unset.mood = 1;
    else (update.$set as Record<string, unknown>).mood = dto.mood;
    if (dto.title === undefined) unset.title = 1;
    else (update.$set as Record<string, unknown>).title = dto.title;
    if (Object.keys(unset).length) update.$unset = unset;

    const run = () =>
      this.model
        .findOneAndUpdate({ userId, date }, update, { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true })
        .lean()
        .exec();
    try {
      return await run();
    } catch (err) {
      // Concurrent upserts for the same day can race on the unique index; the retry then updates the existing doc.
      if ((err as { code?: number }).code === 11000) return run();
      throw err;
    }
  }

  remove(userId: string, date: string) {
    return orNotFound(this.model.findOneAndDelete({ userId, date }).lean().exec(), 'Journal entry');
  }
}

@Controller('journal')
@UseGuards(JwtAuthGuard)
class JournalController {
  constructor(private readonly service: JournalService) {}

  @Get()
  list(@CurrentUser() user: { sub: string }) {
    return this.service.list(user.sub);
  }

  @Put(':date')
  upsert(@CurrentUser() user: { sub: string }, @Param('date') date: string, @Body() dto: UpsertJournalDto) {
    assertValidDate(date);
    return this.service.upsert(user.sub, date, dto);
  }

  @Delete(':date')
  async remove(@CurrentUser() user: { sub: string }, @Param('date') date: string) {
    assertValidDate(date);
    await this.service.remove(user.sub, date);
    return { deleted: true };
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: JournalEntry.name, schema: JournalEntrySchema }])],
  controllers: [JournalController],
  providers: [JournalService],
})
export class JournalModule {}
