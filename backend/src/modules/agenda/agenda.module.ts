import { BadRequestException, Body, Controller, Delete, Get, Injectable, Module, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { PartialType } from '@nestjs/mapped-types';
import { IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { Model, Types } from 'mongoose';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { orNotFound } from '../../common/utils/or-not-found';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function isRealDate(date: string): boolean {
  return DATE_REGEX.test(date) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date);
}

function assertValidDate(date: string, field: string): void {
  let valid = false;
  try {
    valid = isRealDate(date);
  } catch {
    valid = false;
  }
  if (!valid) {
    throw new BadRequestException(`${field} must be a valid YYYY-MM-DD date`);
  }
}

@Schema({ timestamps: true, collection: 'agenda_items' })
class AgendaItem {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, match: DATE_REGEX })
  date!: string;

  @Prop({ required: true, minlength: 1, maxlength: 200 })
  title!: string;

  @Prop({ match: TIME_REGEX })
  time?: string;

  @Prop({ default: false })
  done!: boolean;
}

const AgendaItemSchema = SchemaFactory.createForClass(AgendaItem);
AgendaItemSchema.index({ userId: 1, date: 1 });

class CreateAgendaDto {
  @IsString()
  @Matches(DATE_REGEX, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @Matches(TIME_REGEX, { message: 'time must be HH:mm' })
  time?: string;

  @IsOptional()
  @IsBoolean()
  done?: boolean;
}

class UpdateAgendaDto extends PartialType(CreateAgendaDto) {}

class AgendaQueryDto {
  @IsOptional()
  @IsString()
  from?: string;

  @IsOptional()
  @IsString()
  to?: string;
}

@Injectable()
class AgendaService {
  constructor(@InjectModel(AgendaItem.name) private readonly model: Model<AgendaItem>) {}

  list(userId: string, from?: string, to?: string) {
    const filter: Record<string, unknown> = { userId };
    const range: Record<string, string> = {};
    if (from) range.$gte = from;
    if (to) range.$lte = to;
    if (from || to) filter.date = range;
    return this.model.find(filter).sort({ date: 1, time: 1, createdAt: 1 }).lean().exec();
  }

  create(userId: string, dto: CreateAgendaDto) {
    return this.model.create({ ...dto, userId }).then((doc) => doc.toObject());
  }

  update(userId: string, id: string, dto: UpdateAgendaDto) {
    return orNotFound(
      this.model.findOneAndUpdate({ _id: id, userId }, { $set: dto }, { new: true, runValidators: true }).lean().exec(),
      'Agenda item',
    );
  }

  remove(userId: string, id: string) {
    return orNotFound(this.model.findOneAndDelete({ _id: id, userId }).lean().exec(), 'Agenda item');
  }
}

function assertObjectId(id: string): void {
  if (!Types.ObjectId.isValid(id)) {
    throw new BadRequestException('Invalid id');
  }
}

@Controller('agenda')
@UseGuards(JwtAuthGuard)
class AgendaController {
  constructor(private readonly service: AgendaService) {}

  @Get()
  list(@CurrentUser() user: { sub: string }, @Query() query: AgendaQueryDto) {
    if (query.from) assertValidDate(query.from, 'from');
    if (query.to) assertValidDate(query.to, 'to');
    return this.service.list(user.sub, query.from, query.to);
  }

  @Post()
  create(@CurrentUser() user: { sub: string }, @Body() dto: CreateAgendaDto) {
    assertValidDate(dto.date, 'date');
    return this.service.create(user.sub, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: { sub: string }, @Param('id') id: string, @Body() dto: UpdateAgendaDto) {
    assertObjectId(id);
    if (dto.date) assertValidDate(dto.date, 'date');
    return this.service.update(user.sub, id, dto);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    assertObjectId(id);
    await this.service.remove(user.sub, id);
    return { deleted: true };
  }
}

@Module({
  imports: [MongooseModule.forFeature([{ name: AgendaItem.name, schema: AgendaItemSchema }])],
  controllers: [AgendaController],
  providers: [AgendaService],
})
export class AgendaModule {}
