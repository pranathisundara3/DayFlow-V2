import { PartialType } from '@nestjs/mapped-types';
import { orNotFound } from '../../common/utils/or-not-found';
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
  Post,
  UseGuards,
} from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { Model, Types } from 'mongoose';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

const MAX_TOP_TASKS = 3;

@Schema({ timestamps: true, collection: 'tasks' })
class Task {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 500 })
  text!: string;

  @Prop({ default: false })
  completed!: boolean;

  @Prop({ enum: ['high', 'medium', 'low'] })
  priority?: string;

  @Prop({ default: false })
  top!: boolean;
}
const TaskSchema = SchemaFactory.createForClass(Task);

class TaskDto {
  @IsString()
  @MaxLength(500)
  text!: string;

  @IsOptional()
  @IsBoolean()
  completed?: boolean;

  @IsOptional()
  @IsIn(['high', 'medium', 'low'])
  priority?: string;

  @IsOptional()
  @IsBoolean()
  top?: boolean;
}

class UpdateTaskDto extends PartialType(TaskDto) {}

@Injectable()
class TasksService {
  constructor(@InjectModel(Task.name) private readonly model: Model<Task>) {}

  findAll(userId: string) {
    return this.model.find({ userId }).sort({ createdAt: -1 }).lean().exec();
  }

  /** Throws if making this task an open top task would exceed the limit. */
  private async assertTopCapacity(userId: string, excludeId?: string) {
    const filter: Record<string, unknown> = { userId, top: true, completed: { $ne: true } };
    if (excludeId) filter._id = { $ne: excludeId };
    const count = await this.model.countDocuments(filter).exec();
    if (count >= MAX_TOP_TASKS) {
      throw new BadRequestException('You can only have three top priorities');
    }
  }

  async create(userId: string, dto: TaskDto) {
    if (dto.top && !dto.completed) await this.assertTopCapacity(userId);
    return this.model.create({ ...dto, userId });
  }

  async update(userId: string, id: string, dto: UpdateTaskDto) {
    if (dto.top !== undefined || dto.completed !== undefined) {
      const existing = await orNotFound(
        this.model.findOne({ _id: id, userId }).lean().exec(),
        'Task',
      );
      const willBeTop = dto.top ?? existing.top ?? false;
      const willBeOpen = !(dto.completed ?? existing.completed);
      if (willBeTop && willBeOpen) await this.assertTopCapacity(userId, id);
    }
    return orNotFound(
      this.model.findOneAndUpdate({ _id: id, userId }, dto, { new: true, runValidators: true }).exec(),
      'Task',
    );
  }

  remove(userId: string, id: string) {
    return this.model.deleteOne({ _id: id, userId }).exec();
  }
}

@Controller('tasks')
@UseGuards(JwtAuthGuard)
class TasksController {
  constructor(private readonly service: TasksService) {}

  @Get()
  all(@CurrentUser() user: { sub: string }) {
    return this.service.findAll(user.sub);
  }

  @Post()
  create(@CurrentUser() user: { sub: string }, @Body() dto: TaskDto) {
    return this.service.create(user.sub, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: UpdateTaskDto) {
    return this.service.update(user.sub, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.service.remove(user.sub, id);
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: Task.name, schema: TaskSchema }])],
  controllers: [TasksController],
  providers: [TasksService],
})
export class TasksModule {}
