import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { DATE_REGEX, MASTERIES } from './study-schedule';

@Schema({ timestamps: true, collection: 'study_sessions' })
export class StudySession {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, match: DATE_REGEX })
  date!: string;

  @Prop({ required: true, maxlength: 100 })
  subject!: string;

  @Prop({ type: Types.ObjectId, default: null })
  subjectId?: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, default: null })
  topicId?: Types.ObjectId | null;

  @Prop({ required: true, min: 1, max: 1440 })
  minutes!: number;

  @Prop({ min: 0, max: 1440, default: 0 })
  pausedMinutes?: number;

  @Prop({ type: String, enum: ['timer', 'manual'] })
  source?: 'timer' | 'manual';

  @Prop({ maxlength: 1000, default: '' })
  notes?: string;
}
export const StudySessionSchema = SchemaFactory.createForClass(StudySession);
StudySessionSchema.index({ userId: 1, date: -1 });

@Schema({ timestamps: true, collection: 'study_subjects' })
export class StudySubject {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, minlength: 1, maxlength: 100 })
  name!: string;

  @Prop({ min: 0, max: 10000, default: 0 })
  plannedHours!: number;

  @Prop({ min: 0, max: 168, default: 0 })
  weeklyTargetHours!: number;
}
export const StudySubjectSchema = SchemaFactory.createForClass(StudySubject);
StudySubjectSchema.index({ userId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

@Schema({ timestamps: true, collection: 'study_topics' })
export class StudyTopic {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  subjectId!: Types.ObjectId;

  @Prop({ required: true, minlength: 1, maxlength: 150 })
  name!: string;

  @Prop({ default: false })
  completed!: boolean;

  @Prop({ type: String, enum: MASTERIES, default: 'not_started' })
  mastery!: string;

  @Prop({ min: 0, max: 7, default: 0 })
  revisionStage!: number;

  @Prop({ type: String, default: null, match: DATE_REGEX })
  nextRevision!: string | null;

  @Prop({ type: String, default: null, match: DATE_REGEX })
  lastRevised!: string | null;

  @Prop({ type: [String], default: [] })
  revisionLog!: string[];

  @Prop({ maxlength: 1000, default: '' })
  notes?: string;
}
export const StudyTopicSchema = SchemaFactory.createForClass(StudyTopic);

@Schema({ timestamps: true, collection: 'study_exams' })
export class StudyExam {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, minlength: 1, maxlength: 150 })
  title!: string;

  @Prop({ required: true, match: DATE_REGEX })
  date!: string;

  @Prop({ type: Types.ObjectId, default: null })
  subjectId!: Types.ObjectId | null;

  @Prop({ type: String, enum: ['exam', 'deadline'], default: 'exam' })
  type!: string;
}
export const StudyExamSchema = SchemaFactory.createForClass(StudyExam);
StudyExamSchema.index({ userId: 1, date: 1 });
