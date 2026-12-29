import { PartialType } from '@nestjs/mapped-types';
import { BadRequestException, Body, Controller, Delete, Get, Injectable, NotFoundException, Module, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Model, Types } from 'mongoose';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { orNotFound } from '../../common/utils/or-not-found';

const CATEGORIES = ['health', 'career', 'learning', 'money', 'personal'];
const STATUSES = ['active', 'done', 'paused'];

@Schema({ _id: false })
class GoalMilestone {
  @Prop({ required: true, maxlength: 200 })
  text!: string;

  @Prop({ required: true, default: false })
  done!: boolean;
}
const GoalMilestoneSchema = SchemaFactory.createForClass(GoalMilestone);

@Schema({ timestamps: true, collection: 'goals' })
class Goal {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, maxlength: 150 })
  title!: string;

  @Prop({ maxlength: 1000 })
  description?: string;

  @Prop({ enum: CATEGORIES, required: true, default: 'personal' })
  category!: string;

  @Prop()
  targetDate?: string;

  @Prop({ enum: STATUSES, required: true, default: 'active' })
  status!: string;

  @Prop({ type: [GoalMilestoneSchema], default: [] })
  milestones!: GoalMilestone[];
}
const GoalSchema = SchemaFactory.createForClass(Goal);
GoalSchema.index({ userId: 1, createdAt: -1 });

class MilestoneDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  text!: string;

  @IsBoolean()
  done!: boolean;
}

class GoalDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsIn(CATEGORIES)
  category!: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'targetDate must be YYYY-MM-DD' })
  targetDate?: string;

  @IsOptional()
  @IsIn(STATUSES)
  status?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => MilestoneDto)
  milestones?: MilestoneDto[];
}

class UpdateGoalDto extends PartialType(GoalDto) {}

/** The regex alone lets 2026-99-99 through, which the UI cannot render. */
function assertRealDate(value: string | null | undefined): void {
  if (!value) return;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('targetDate must be a real calendar date');
  }
}

@Injectable()
class GoalsService {
  constructor(@InjectModel(Goal.name) private readonly model: Model<Goal>) {}

  list(userId: string) {
    return this.model.find({ userId }).sort({ createdAt: -1 }).lean().exec();
  }

  create(userId: string, dto: GoalDto) {
    assertRealDate(dto.targetDate);
    return this.model.create({ ...dto, userId });
  }

  update(userId: string, id: string, dto: UpdateGoalDto) {
    assertRealDate(dto.targetDate);
    return orNotFound(
      this.model.findOneAndUpdate({ _id: id, userId }, dto, { new: true, runValidators: true }).exec(),
      'Goal',
    );
  }

  async remove(userId: string, id: string) {
    const res = await this.model.deleteOne({ _id: id, userId }).exec();
    if (res.deletedCount === 0) throw new NotFoundException('Goal not found');
    return { deleted: true };
  }
}

@Controller('goals')
@UseGuards(JwtAuthGuard)
class GoalsController {
  constructor(private readonly service: GoalsService) {}

  @Get()
  list(@CurrentUser() user: { sub: string }) {
    return this.service.list(user.sub);
  }

  @Post()
  create(@CurrentUser() user: { sub: string }, @Body() dto: GoalDto) {
    return this.service.create(user.sub, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: UpdateGoalDto) {
    return this.service.update(user.sub, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.service.remove(user.sub, id);
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: Goal.name, schema: GoalSchema }])],
  controllers: [GoalsController],
  providers: [GoalsService],
})
export class GoalsModule {}
