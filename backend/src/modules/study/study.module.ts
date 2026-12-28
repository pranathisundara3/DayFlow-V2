import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { StudyAiController, StudyAiService } from './study-ai';
import {
  StudyExamsController,
  StudySessionsController,
  StudySubjectsController,
  StudyTopicsController,
} from './study.controllers';
import {
  StudyExam,
  StudyExamSchema,
  StudySession,
  StudySessionSchema,
  StudySubject,
  StudySubjectSchema,
  StudyTopic,
  StudyTopicSchema,
} from './study.schemas';
import { StudyService } from './study.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: StudySession.name, schema: StudySessionSchema },
      { name: StudySubject.name, schema: StudySubjectSchema },
      { name: StudyTopic.name, schema: StudyTopicSchema },
      { name: StudyExam.name, schema: StudyExamSchema },
    ]),
  ],
  // Literal-prefixed controllers come first so '/study/:id' never captures them.
  controllers: [
    StudySubjectsController,
    StudyTopicsController,
    StudyExamsController,
    StudyAiController,
    StudySessionsController,
  ],
  providers: [StudyService, StudyAiService],
})
export class StudyModule {}
