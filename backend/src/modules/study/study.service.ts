import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { orNotFound } from '../../common/utils/or-not-found';
import {
  ExamDto,
  ReviseTopicDto,
  StudySessionDto,
  SubjectDto,
  TopicDto,
  UpdateExamDto,
  UpdateStudySessionDto,
  UpdateSubjectDto,
  UpdateTopicDto,
} from './study.dto';
import { StudyExam, StudySession, StudySubject, StudyTopic } from './study.schemas';
import { addDays, computeRevision, isValidDate, todayUtc } from './study-schedule';

function assertObjectId(id: string, what: string): void {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundException(`${what} not found`);
}

function assertDate(date: string, field: string): void {
  if (!isValidDate(date)) throw new BadRequestException(`${field} must be a valid YYYY-MM-DD date`);
}

/** PartialType/IsOptional lets null through; reject it for fields that are not nullable. */
function rejectNulls(dto: object, fields: string[]): void {
  for (const field of fields) {
    if ((dto as Record<string, unknown>)[field] === null) throw new BadRequestException(`${field} must not be null`);
  }
}

/** Revision history is kept bounded so a topic document cannot grow forever. */
const MAX_REVISION_LOG = 200;

const SESSION_NON_NULL = ['date', 'subject', 'minutes', 'pausedMinutes', 'source', 'notes'];
const SUBJECT_NON_NULL = ['name', 'plannedHours', 'weeklyTargetHours'];
const EXAM_NON_NULL = ['title', 'date', 'type'];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class StudyService {
  constructor(
    @InjectModel(StudySession.name) private readonly sessions: Model<StudySession>,
    @InjectModel(StudySubject.name) private readonly subjects: Model<StudySubject>,
    @InjectModel(StudyTopic.name) private readonly topics: Model<StudyTopic>,
    @InjectModel(StudyExam.name) private readonly exams: Model<StudyExam>,
  ) {}

  // ---------- helpers ----------

  /** Returns the subject if it belongs to the user, else throws 400. */
  private async requireOwnedSubject(userId: string, subjectId: string) {
    const subject = Types.ObjectId.isValid(subjectId)
      ? await this.subjects.findOne({ _id: subjectId, userId }).lean().exec()
      : null;
    if (!subject) throw new BadRequestException('subjectId does not match one of your subjects');
    return subject;
  }

  private async requireOwnedTopic(userId: string, topicId: string) {
    const topic = Types.ObjectId.isValid(topicId)
      ? await this.topics.findOne({ _id: topicId, userId }).lean().exec()
      : null;
    if (!topic) throw new BadRequestException('topicId does not match one of your topics');
    return topic;
  }

  // ---------- sessions ----------

  list(userId: string) {
    return this.sessions.find({ userId }).sort({ date: -1, createdAt: -1 }).lean().exec();
  }

  async create(userId: string, dto: StudySessionDto) {
    rejectNulls(dto, SESSION_NON_NULL);
    assertDate(dto.date, 'date');
    const data: Record<string, unknown> = { ...dto, userId };
    if (dto.subjectId) {
      const subject = await this.requireOwnedSubject(userId, dto.subjectId);
      if (!dto.subject) data.subject = subject.name;
    }
    if (dto.topicId) await this.requireOwnedTopic(userId, dto.topicId);
    return this.sessions.create(data);
  }

  async update(userId: string, id: string, dto: UpdateStudySessionDto) {
    assertObjectId(id, 'Study session');
    rejectNulls(dto, SESSION_NON_NULL);
    if (dto.date !== undefined) assertDate(dto.date, 'date');
    if (dto.subjectId) await this.requireOwnedSubject(userId, dto.subjectId);
    if (dto.topicId) await this.requireOwnedTopic(userId, dto.topicId);
    return orNotFound(
      this.sessions.findOneAndUpdate({ _id: id, userId }, dto, { new: true, runValidators: true }).lean().exec(),
      'Study session',
    );
  }

  async remove(userId: string, id: string) {
    assertObjectId(id, 'Study session');
    const result = await this.sessions.deleteOne({ _id: id, userId }).exec();
    if (result.deletedCount === 0) throw new NotFoundException('Study session not found');
    return { deleted: true };
  }

  // ---------- subjects ----------

  listSubjects(userId: string) {
    return this.subjects
      .find({ userId })
      .collation({ locale: 'en', strength: 2 })
      .sort({ name: 1 })
      .lean()
      .exec();
  }

  private async assertNameFree(userId: string, name: string, exceptId?: string) {
    const filter: Record<string, unknown> = {
      userId,
      name: new RegExp(`^${escapeRegex(name)}$`, 'i'),
    };
    if (exceptId) filter._id = { $ne: exceptId };
    if (await this.subjects.exists(filter)) {
      throw new ConflictException('A subject with that name already exists');
    }
  }

  async createSubject(userId: string, dto: SubjectDto) {
    rejectNulls(dto, SUBJECT_NON_NULL);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('name must not be empty');
    await this.assertNameFree(userId, name);
    try {
      return await this.subjects.create({ ...dto, name, userId });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        throw new ConflictException('A subject with that name already exists');
      }
      throw err;
    }
  }

  async updateSubject(userId: string, id: string, dto: UpdateSubjectDto) {
    assertObjectId(id, 'Subject');
    rejectNulls(dto, SUBJECT_NON_NULL);
    const update = { ...dto };
    if (update.name !== undefined) {
      update.name = update.name.trim();
      if (!update.name) throw new BadRequestException('name must not be empty');
      await this.assertNameFree(userId, update.name, id);
    }
    let subject;
    try {
      subject = await orNotFound(
        this.subjects.findOneAndUpdate({ _id: id, userId }, update, { new: true, runValidators: true }).lean().exec(),
        'Subject',
      );
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        throw new ConflictException('A subject with that name already exists');
      }
      throw err;
    }
    if (update.name !== undefined) {
      await this.sessions.updateMany({ userId, subjectId: id }, { $set: { subject: update.name } }).exec();
    }
    return subject;
  }

  async removeSubject(userId: string, id: string) {
    assertObjectId(id, 'Subject');
    const result = await this.subjects.deleteOne({ _id: id, userId }).exec();
    if (result.deletedCount === 0) throw new NotFoundException('Subject not found');
    const topicIds = (await this.topics.find({ userId, subjectId: id }, { _id: 1 }).lean().exec()).map((t) => t._id);
    await Promise.all([
      this.topics.deleteMany({ userId, subjectId: id }).exec(),
      this.sessions
        .updateMany({ userId, $or: [{ subjectId: id }, { topicId: { $in: topicIds } }] }, { $set: { subjectId: null, topicId: null } })
        .exec(),
      this.exams.updateMany({ userId, subjectId: id }, { $set: { subjectId: null } }).exec(),
    ]);
    return { deleted: true };
  }

  // ---------- topics ----------

  listTopics(userId: string, subjectId?: string) {
    const filter: Record<string, unknown> = { userId };
    if (subjectId) filter.subjectId = subjectId;
    return this.topics.find(filter).sort({ createdAt: 1 }).lean().exec();
  }

  async createTopic(userId: string, dto: TopicDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('name must not be empty');
    await this.requireOwnedSubject(userId, dto.subjectId);
    return this.topics.create({ subjectId: dto.subjectId, name, userId });
  }

  async updateTopic(userId: string, id: string, dto: UpdateTopicDto) {
    assertObjectId(id, 'Topic');
    rejectNulls(dto, ['name', 'completed', 'mastery', 'today']);
    const topic = await orNotFound(this.topics.findOne({ _id: id, userId }).exec(), 'Topic');
    const today = dto.today ?? todayUtc();
    assertDate(today, 'today');

    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) throw new BadRequestException('name must not be empty');
      topic.name = name;
    }
    if (dto.notes !== undefined) topic.notes = dto.notes ?? '';

    if (dto.mastery !== undefined) {
      topic.mastery = dto.mastery;
      if (dto.mastery === 'needs_revision' && (!topic.nextRevision || topic.nextRevision > today)) {
        topic.nextRevision = today;
      }
    }

    if (dto.completed !== undefined) {
      const becameComplete = dto.completed && !topic.completed;
      topic.completed = dto.completed;
      if (becameComplete && !topic.nextRevision) {
        if (topic.mastery === 'not_started') topic.mastery = 'learning';
        topic.revisionStage = 0;
        topic.nextRevision = addDays(today, 1);
      }
    }
    await topic.save();
    return topic.toJSON();
  }

  async reviseTopic(userId: string, id: string, dto: ReviseTopicDto) {
    assertObjectId(id, 'Topic');
    assertDate(dto.date, 'date');
    const topic = await orNotFound(this.topics.findOne({ _id: id, userId }).exec(), 'Topic');
    const result = computeRevision(topic.revisionStage ?? 0, dto.date, dto.rating);
    topic.revisionStage = result.revisionStage;
    topic.mastery = result.mastery;
    topic.lastRevised = result.lastRevised;
    topic.nextRevision = result.nextRevision;
    topic.revisionLog = [...(topic.revisionLog ?? []), dto.date].slice(-MAX_REVISION_LOG);
    topic.completed = true;
    await topic.save();
    return topic.toJSON();
  }

  async removeTopic(userId: string, id: string) {
    assertObjectId(id, 'Topic');
    const result = await this.topics.deleteOne({ _id: id, userId }).exec();
    if (result.deletedCount === 0) throw new NotFoundException('Topic not found');
    await this.sessions.updateMany({ userId, topicId: id }, { $set: { topicId: null } }).exec();
    return { deleted: true };
  }

  // ---------- exams ----------

  listExams(userId: string) {
    return this.exams.find({ userId }).sort({ date: 1, createdAt: 1 }).lean().exec();
  }

  async createExam(userId: string, dto: ExamDto) {
    rejectNulls(dto, EXAM_NON_NULL);
    assertDate(dto.date, 'date');
    if (dto.subjectId) await this.requireOwnedSubject(userId, dto.subjectId);
    return this.exams.create({ ...dto, userId });
  }

  async updateExam(userId: string, id: string, dto: UpdateExamDto) {
    assertObjectId(id, 'Exam');
    rejectNulls(dto, EXAM_NON_NULL);
    if (dto.date !== undefined) assertDate(dto.date, 'date');
    if (dto.subjectId) await this.requireOwnedSubject(userId, dto.subjectId);
    return orNotFound(
      this.exams.findOneAndUpdate({ _id: id, userId }, dto, { new: true, runValidators: true }).lean().exec(),
      'Exam',
    );
  }

  async removeExam(userId: string, id: string) {
    assertObjectId(id, 'Exam');
    const result = await this.exams.deleteOne({ _id: id, userId }).exec();
    if (result.deletedCount === 0) throw new NotFoundException('Exam not found');
    return { deleted: true };
  }
}
