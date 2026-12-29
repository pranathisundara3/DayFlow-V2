import { BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, Module, NotFoundException, OnModuleInit, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Model, Types } from 'mongoose';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { orNotFound } from '../../common/utils/or-not-found';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

// A date such as 2027-13-40 parses to an Invalid Date, whose toISOString() throws, so check validity first.
function isRealDate(date: string): boolean {
  if (!DATE_REGEX.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
}

/** Journal entries. A day can hold any number of entries; each one is addressed by its own id. */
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
// Not unique: several entries per day are allowed.
JournalEntrySchema.index({ userId: 1, date: -1, createdAt: -1 });

class CreateJournalDto {
  @IsString()
  @Matches(DATE_REGEX, { message: 'date must be in YYYY-MM-DD format' })
  date!: string;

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

/** Every field optional. `mood` and `title` accept null to clear them. */
class UpdateJournalDto {
  @IsOptional()
  @Matches(DATE_REGEX, { message: 'date must be in YYYY-MM-DD format' })
  date?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  mood?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  title?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: 'text must not be empty' })
  @MaxLength(10000)
  text?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  gratitude?: string[];
}

@Injectable()
class JournalService implements OnModuleInit {
  private readonly logger = new Logger(JournalService.name);

  constructor(@InjectModel(JournalEntry.name) private readonly model: Model<JournalEntry>) {}

  // Earlier versions allowed one entry per day through a unique {userId, date} index. syncIndexes drops
  // indexes that are no longer in the schema, so existing databases pick up the new rule on startup.
  async onModuleInit() {
    try {
      await this.model.syncIndexes();
    } catch (err) {
      this.logger.warn(`Could not sync journal indexes: ${(err as Error).name}`);
    }
  }

  list(userId: string) {
    return this.model.find({ userId }).sort({ date: -1, createdAt: -1 }).lean().exec();
  }

  async create(userId: string, dto: CreateJournalDto) {
    if (!isRealDate(dto.date)) throw new BadRequestException('date must be a valid YYYY-MM-DD string');
    const doc = await this.model.create({
      userId,
      date: dto.date,
      text: dto.text,
      gratitude: dto.gratitude ?? [],
      ...(dto.mood !== undefined ? { mood: dto.mood } : {}),
      ...(dto.title !== undefined ? { title: dto.title } : {}),
    });
    return doc.toObject();
  }

  async update(userId: string, id: string, dto: UpdateJournalDto) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Journal entry not found');
    if (dto.date !== undefined && !isRealDate(dto.date)) throw new BadRequestException('date must be a valid YYYY-MM-DD string');

    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    if (dto.date !== undefined) set.date = dto.date;
    if (dto.text !== undefined) set.text = dto.text;
    if (dto.gratitude !== undefined) set.gratitude = dto.gratitude;
    if (dto.mood === null) unset.mood = 1;
    else if (dto.mood !== undefined) set.mood = dto.mood;
    if (dto.title === null) unset.title = 1;
    else if (dto.title !== undefined) set.title = dto.title;

    const update: Record<string, unknown> = {};
    if (Object.keys(set).length) update.$set = set;
    if (Object.keys(unset).length) update.$unset = unset;
    if (!Object.keys(update).length) return orNotFound(this.model.findOne({ _id: id, userId }).lean().exec(), 'Journal entry');

    return orNotFound(this.model.findOneAndUpdate({ _id: id, userId }, update, { new: true, runValidators: true }).lean().exec(), 'Journal entry');
  }

  async remove(userId: string, id: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Journal entry not found');
    await orNotFound(this.model.findOneAndDelete({ _id: id, userId }).lean().exec(), 'Journal entry');
    return { deleted: true };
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

  @Post()
  create(@CurrentUser() user: { sub: string }, @Body() dto: CreateJournalDto) {
    return this.service.create(user.sub, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: UpdateJournalDto) {
    return this.service.update(user.sub, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.service.remove(user.sub, id);
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: JournalEntry.name, schema: JournalEntrySchema }])],
  controllers: [JournalController],
  providers: [JournalService],
})
export class JournalModule {}
