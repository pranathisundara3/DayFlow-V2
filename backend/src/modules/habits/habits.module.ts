import { Body, Controller, Delete, Get, Injectable, Module, Param, ParseArrayPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { PartialType } from '@nestjs/mapped-types';
import {
  IsNumber, IsObject, IsOptional, IsString, Length, Matches, Min, MaxLength, Validate,
  ValidationArguments, ValidatorConstraint, ValidatorConstraintInterface,
} from 'class-validator';
import { Model, Types } from 'mongoose';
import { NotFoundException } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { orNotFound } from '../../common/utils/or-not-found';

@Schema({ timestamps: true, collection: 'habits' })
export class Habit {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true }) userId!: Types.ObjectId;
  @Prop({ required: true, maxlength: 100 }) name!: string;
  @Prop({ required: true }) icon!: string;
  @Prop() target?: number;
  @Prop({ type: Object, default: {} }) completions!: Record<string, boolean | number>;
}
export const HabitSchema = SchemaFactory.createForClass(Habit);

@Schema({ timestamps: true, collection: 'gym_settings' })
class GymSettings {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true }) userId!: Types.ObjectId;
  @Prop({ type: Object, default: {} }) data!: Record<string, unknown>;
}
const GymSettingsSchema = SchemaFactory.createForClass(GymSettings);

// Legacy replace-all payload (used by the old Habits page).
class HabitDto {
  @IsString() @MaxLength(100) name!: string;
  @IsString() icon!: string;
  @IsOptional() @IsNumber() target?: number;
  @IsObject() completions!: Record<string, boolean | number>;
}
class GymSettingsDto { @IsObject() data!: Record<string, unknown>; }

class CreateHabitDto {
  @IsString() @Length(1, 100) name!: string;
  @IsString() icon!: string;
  @IsOptional() @IsNumber() @Min(0) target?: number;
}
class UpdateHabitDto extends PartialType(CreateHabitDto) {}

@ValidatorConstraint({ name: 'completionValue', async: false })
class CompletionValueConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
  }
  defaultMessage(args: ValidationArguments) {
    return `${args.property} must be a boolean, a number >= 0, or null`;
  }
}
@ValidatorConstraint({ name: 'realDate', async: false })
class RealDateConstraint implements ValidatorConstraintInterface {
  validate(value: unknown) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }
  defaultMessage() { return 'date must be a real YYYY-MM-DD date'; }
}
class SetCompletionDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @Validate(RealDateConstraint) date!: string;
  @Validate(CompletionValueConstraint) value!: boolean | number | null;
}

@Injectable()
class HabitsService {
  constructor(
    @InjectModel(Habit.name) private readonly habits: Model<Habit>,
    @InjectModel(GymSettings.name) private readonly gym: Model<GymSettings>,
  ) {}

  list(userId: string) { return this.habits.find({ userId }).sort({ createdAt: 1 }).lean().exec(); }

  async save(userId: string, dto: HabitDto[]) {
    const oldIds = (await this.habits.find({ userId }).select('_id').lean().exec()).map(h => h._id);
    const created = dto.length ? await this.habits.insertMany(dto.map(item => ({ ...item, userId }))) : [];
    if (oldIds.length) await this.habits.deleteMany({ userId, _id: { $in: oldIds } });
    return created;
  }

  async create(userId: string, dto: CreateHabitDto) {
    const doc = await this.habits.create({ ...dto, userId, completions: {} });
    return doc.toObject();
  }

  private assertId(id: string) { if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Habit not found'); }

  update(userId: string, id: string, dto: UpdateHabitDto) {
    this.assertId(id);
    return orNotFound(this.habits.findOneAndUpdate({ _id: id, userId }, { $set: dto }, { new: true }).lean().exec(), 'Habit');
  }

  setCompletion(userId: string, id: string, dto: SetCompletionDto) {
    this.assertId(id);
    const path = `completions.${dto.date}`;
    const update = dto.value === null ? { $unset: { [path]: '' } } : { $set: { [path]: dto.value } };
    return orNotFound(this.habits.findOneAndUpdate({ _id: id, userId }, update, { new: true }).lean().exec(), 'Habit');
  }

  async remove(userId: string, id: string) {
    this.assertId(id);
    await orNotFound(this.habits.findOneAndDelete({ _id: id, userId }).lean().exec(), 'Habit');
    return { deleted: true };
  }

  gymSettings(userId: string) { return this.gym.findOneAndUpdate({ userId }, { $setOnInsert: { data: {} } }, { upsert: true, new: true }).lean().exec(); }
  saveGym(userId: string, dto: GymSettingsDto) { return this.gym.findOneAndUpdate({ userId }, dto, { upsert: true, new: true }).lean().exec(); }
}

@Controller('habits')
@UseGuards(JwtAuthGuard)
class HabitsController {
  constructor(private readonly service: HabitsService) {}

  @Get() list(@CurrentUser() user: { sub: string }) { return this.service.list(user.sub); }

  @Post() create(@CurrentUser() user: { sub: string }, @Body() dto: CreateHabitDto) { return this.service.create(user.sub, dto); }

  @Patch() save(
    @CurrentUser() user: { sub: string },
    @Body(new ParseArrayPipe({ items: HabitDto, whitelist: true, forbidNonWhitelisted: true })) dto: HabitDto[],
  ) { return this.service.save(user.sub, dto); }

  @Get('gym') gym(@CurrentUser() user: { sub: string }) { return this.service.gymSettings(user.sub); }
  @Patch('gym') saveGym(@CurrentUser() user: { sub: string }, @Body() dto: GymSettingsDto) { return this.service.saveGym(user.sub, dto); }

  // Param routes must stay AFTER the literal `PATCH /habits/gym` above.
  @Patch(':id') update(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: UpdateHabitDto) {
    return this.service.update(user.sub, id, dto);
  }

  @Patch(':id/completions') setCompletion(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: SetCompletionDto) {
    return this.service.setCompletion(user.sub, id, dto);
  }

  @Delete(':id') remove(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.service.remove(user.sub, id);
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: Habit.name, schema: HabitSchema }, { name: GymSettings.name, schema: GymSettingsSchema }])],
  controllers: [HabitsController],
  providers: [HabitsService],
})
export class HabitsModule {}
