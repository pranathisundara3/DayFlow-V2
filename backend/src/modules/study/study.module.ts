import { PartialType } from '@nestjs/mapped-types';
import { Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Model, Types } from 'mongoose';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { orNotFound } from '../../common/utils/or-not-found';

@Schema({ timestamps: true, collection: 'study_sessions' })
class StudySession {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, match: /^\d{4}-\d{2}-\d{2}$/ })
  date!: string;

  @Prop({ required: true, maxlength: 100 })
  subject!: string;

  @Prop({ required: true, min: 1, max: 1440 })
  minutes!: number;

  @Prop({ maxlength: 1000, default: '' })
  notes?: string;
}

const StudySessionSchema = SchemaFactory.createForClass(StudySession);
StudySessionSchema.index({ userId: 1, date: -1 });

class StudySessionDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  subject!: string;

  @IsInt()
  @Min(1)
  @Max(1440)
  minutes!: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

class UpdateStudySessionDto extends PartialType(StudySessionDto) {}

@Injectable()
class StudyService {
  constructor(@InjectModel(StudySession.name) private readonly sessions: Model<StudySession>) {}

  list(userId: string) {
    return this.sessions.find({ userId }).sort({ date: -1, createdAt: -1 }).lean().exec();
  }

  create(userId: string, dto: StudySessionDto) {
    return this.sessions.create({ ...dto, userId });
  }

  update(userId: string, id: string, dto: UpdateStudySessionDto) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Study session not found');
    return orNotFound(
      this.sessions.findOneAndUpdate({ _id: id, userId }, dto, { new: true, runValidators: true }).exec(),
      'Study session',
    );
  }

  async remove(userId: string, id: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Study session not found');
    const result = await this.sessions.deleteOne({ _id: id, userId }).exec();
    if (result.deletedCount === 0) throw new NotFoundException('Study session not found');
    return { deleted: true };
  }
}

@Controller('study')
@UseGuards(JwtAuthGuard)
class StudyController {
  constructor(private readonly service: StudyService) {}

  @Get()
  list(@CurrentUser() user: { sub: string }) {
    return this.service.list(user.sub);
  }

  @Post()
  create(@CurrentUser() user: { sub: string }, @Body() dto: StudySessionDto) {
    return this.service.create(user.sub, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: UpdateStudySessionDto) {
    return this.service.update(user.sub, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.service.remove(user.sub, id);
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: StudySession.name, schema: StudySessionSchema }])],
  controllers: [StudyController],
  providers: [StudyService],
})
export class StudyModule {}
