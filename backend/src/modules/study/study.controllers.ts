import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import {
  ExamDto,
  ReviseTopicDto,
  StudySessionDto,
  SubjectDto,
  TopicDto,
  TopicsQueryDto,
  UpdateExamDto,
  UpdateStudySessionDto,
  UpdateSubjectDto,
  UpdateTopicDto,
} from './study.dto';
import { StudyService } from './study.service';

type AuthUser = { sub: string };

@Controller('study/subjects')
@UseGuards(JwtAuthGuard)
export class StudySubjectsController {
  constructor(private readonly service: StudyService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.service.listSubjects(user.sub);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: SubjectDto) {
    return this.service.createSubject(user.sub, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateSubjectDto) {
    return this.service.updateSubject(user.sub, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.removeSubject(user.sub, id);
  }
}

@Controller('study/topics')
@UseGuards(JwtAuthGuard)
export class StudyTopicsController {
  constructor(private readonly service: StudyService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: TopicsQueryDto) {
    return this.service.listTopics(user.sub, query.subjectId);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: TopicDto) {
    return this.service.createTopic(user.sub, dto);
  }

  @Post(':id/revise')
  revise(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReviseTopicDto) {
    return this.service.reviseTopic(user.sub, id, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateTopicDto) {
    return this.service.updateTopic(user.sub, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.removeTopic(user.sub, id);
  }
}

@Controller('study/exams')
@UseGuards(JwtAuthGuard)
export class StudyExamsController {
  constructor(private readonly service: StudyService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.service.listExams(user.sub);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: ExamDto) {
    return this.service.createExam(user.sub, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateExamDto) {
    return this.service.updateExam(user.sub, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.removeExam(user.sub, id);
  }
}

@Controller('study')
@UseGuards(JwtAuthGuard)
export class StudySessionsController {
  constructor(private readonly service: StudyService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.service.list(user.sub);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: StudySessionDto) {
    return this.service.create(user.sub, dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateStudySessionDto) {
    return this.service.update(user.sub, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.remove(user.sub, id);
  }
}
