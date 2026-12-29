import { BadRequestException, Body, Controller, Get, Injectable, Module, Post, Query, UseGuards } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
  registerDecorator,
  type ValidationOptions,
} from 'class-validator';
import { Model, Types } from 'mongoose';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

/**
 * Generic last-write-wins sync for offline-first clients.
 *
 * Records live in `sync_records`, independent of the legacy per-feature collections (e.g. `agenda_items`),
 * which are untouched. To sync another collection, add its name (and optional shape check) to COLLECTIONS.
 */

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

const MAX_CHANGES = 500;
const PULL_LIMIT = 500;
const MAX_DATA_BYTES = 20 * 1024;
const MAX_DEPTH = 6;
const MAX_TIMESTAMP = 8_640_000_000_000_000; // JS Date range, keeps values well inside double precision

/** Allowlisted collections. The optional check throws a message when `data` has the wrong shape. */
const COLLECTIONS: Record<string, ((data: Record<string, unknown>) => string | null) | null> = {
  agenda: (d) => {
    if (typeof d.date !== 'string' || !DATE_REGEX.test(d.date)) return 'agenda.date must be YYYY-MM-DD';
    if (typeof d.title !== 'string' || d.title.length < 1 || d.title.length > 200) return 'agenda.title must be 1-200 characters';
    if (d.time !== undefined && (typeof d.time !== 'string' || !TIME_REGEX.test(d.time))) return 'agenda.time must be HH:mm';
    if (typeof d.done !== 'boolean') return 'agenda.done must be a boolean';
    return null;
  },
};
const COLLECTION_NAMES = Object.keys(COLLECTIONS);

/** Plain JSON object, no operator-like keys ($, .), bounded depth. */
function isSafePlainObject(value: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  if (value === null || typeof value !== 'object') return true;
  if (Array.isArray(value)) return value.every((v) => isSafePlainObject(v, depth + 1));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k.startsWith('$') || k.includes('.') || k === '__proto__') return false;
    if (!isSafePlainObject(v, depth + 1)) return false;
  }
  return true;
}

function IsSyncData(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isSyncData',
      target: object.constructor,
      propertyName,
      options: { message: `data must be a plain JSON object under ${MAX_DATA_BYTES} bytes`, ...options },
      validator: {
        validate(value: unknown) {
          if (!value || typeof value !== 'object' || Array.isArray(value) || !isSafePlainObject(value)) return false;
          return Buffer.byteLength(JSON.stringify(value), 'utf8') <= MAX_DATA_BYTES;
        },
      },
    });
}

// The field named `collection` (the logical collection of a record) is a reserved Mongoose path; it only
// triggers a warning, which is silenced here because the field is read through lean() queries.
@Schema({ collection: 'sync_records', suppressReservedKeysWarning: true })
class SyncRecord {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ required: true })
  collection!: string;

  @Prop({ required: true })
  id!: string;

  @Prop({ type: Object, default: {} })
  data!: Record<string, unknown>;

  @Prop({ required: true })
  updatedAt!: number;

  @Prop({ type: Number, default: null })
  deletedAt!: number | null;

  @Prop({ required: true })
  serverSeq!: number;
}

const SyncRecordSchema = SchemaFactory.createForClass(SyncRecord);
SyncRecordSchema.index({ userId: 1, collection: 1, id: 1 }, { unique: true });
SyncRecordSchema.index({ userId: 1, serverSeq: 1 });

@Schema({ collection: 'sync_counters' })
class SyncCounter {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true })
  userId!: Types.ObjectId;

  @Prop({ required: true, default: 0 })
  seq!: number;
}
const SyncCounterSchema = SchemaFactory.createForClass(SyncCounter);

class SyncChangeDto {
  @IsString()
  @IsIn(COLLECTION_NAMES)
  collection!: string;

  @IsUUID()
  id!: string;

  @IsObject()
  @IsSyncData()
  data!: Record<string, unknown>;

  @IsInt()
  @Min(0)
  @Max(MAX_TIMESTAMP)
  updatedAt!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_TIMESTAMP)
  deletedAt?: number | null;
}

class PushDto {
  @IsArray()
  @ArrayMaxSize(MAX_CHANGES)
  @ValidateNested({ each: true })
  @Type(() => SyncChangeDto)
  changes!: SyncChangeDto[];
}

class PullQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  since?: number;

  @IsOptional()
  @IsString()
  @IsIn(COLLECTION_NAMES)
  collection?: string;
}

@Injectable()
class SyncService {
  constructor(
    @InjectModel(SyncRecord.name) private readonly records: Model<SyncRecord>,
    @InjectModel(SyncCounter.name) private readonly counters: Model<SyncCounter>,
  ) {}

  /** Atomically reserves `n` consecutive sequence numbers; returns the last one reserved. */
  private async reserve(userId: string, n: number): Promise<number> {
    const run = () => this.counters.findOneAndUpdate({ userId }, { $inc: { seq: n } }, { new: true, upsert: true }).lean().exec();
    let doc;
    try {
      doc = await run();
    } catch (err) {
      // Two first-ever requests can race on the unique userId index; the retry then increments the existing doc.
      if ((err as { code?: number }).code === 11000) doc = await run();
      else throw err;
    }
    return doc!.seq;
  }

  async push(userId: string, changes: SyncChangeDto[]) {
    // Within one request keep only the newest change per record.
    const latest = new Map<string, SyncChangeDto>();
    for (const c of changes) {
      const shapeCheck = COLLECTIONS[c.collection];
      const problem = shapeCheck && c.deletedAt == null ? shapeCheck(c.data) : null;
      if (problem) throw new BadRequestException(problem);
      const key = `${c.collection}\u0000${c.id}`;
      const prev = latest.get(key);
      if (!prev || c.updatedAt > prev.updatedAt) latest.set(key, c);
    }
    const unique = [...latest.values()];
    let applied = 0;
    let lastSeq = 0;

    if (unique.length) {
      lastSeq = await this.reserve(userId, unique.length);
      const firstSeq = lastSeq - unique.length + 1;
      const ops = unique.map((c, i) => ({
        updateOne: {
          // Only matches when the stored copy is strictly older. If it is equal or newer, the upsert tries to
          // insert, hits the unique index (E11000) and the change is reported as ignored. This makes
          // last-write-wins atomic and duplicate pushes idempotent.
          filter: { userId: new Types.ObjectId(userId), collection: c.collection, id: c.id, updatedAt: { $lt: c.updatedAt } },
          update: { $set: { data: c.data, updatedAt: c.updatedAt, deletedAt: c.deletedAt ?? null, serverSeq: firstSeq + i } },
          upsert: true,
        },
      }));
      let rejected = 0;
      try {
        await this.records.bulkWrite(ops, { ordered: false });
      } catch (err) {
        const writeErrors = (err as { writeErrors?: Array<{ code?: number; err?: { code?: number } }> }).writeErrors;
        if (!writeErrors || writeErrors.some((e) => (e.code ?? e.err?.code) !== 11000)) throw err;
        rejected = writeErrors.length;
      }
      applied = unique.length - rejected;
    }
    return { applied, ignored: changes.length - applied, serverSeq: lastSeq || (await this.currentSeq(userId)) };
  }

  private async currentSeq(userId: string): Promise<number> {
    const doc = await this.counters.findOne({ userId }).lean().exec();
    return doc?.seq ?? 0;
  }

  async pull(userId: string, since: number, collection?: string) {
    const filter: Record<string, unknown> = { userId: new Types.ObjectId(userId), serverSeq: { $gt: since } };
    if (collection) filter.collection = collection;
    const rows = await this.records
      .find(filter)
      .sort({ serverSeq: 1 })
      .limit(PULL_LIMIT + 1)
      .lean()
      .exec();
    const hasMore = rows.length > PULL_LIMIT;
    const page = hasMore ? rows.slice(0, PULL_LIMIT) : rows;
    const records = page.map((r) => ({
      collection: r.collection,
      id: r.id,
      data: r.data,
      updatedAt: r.updatedAt,
      deletedAt: r.deletedAt ?? null,
      serverSeq: r.serverSeq,
    }));
    // Cursor is the last record returned; once drained, the client is told the latest counter value.
    const serverSeq = hasMore ? page[page.length - 1].serverSeq : Math.max(since, await this.currentSeq(userId));
    return { records, serverSeq, hasMore };
  }
}

@Controller('sync')
@UseGuards(JwtAuthGuard)
class SyncController {
  constructor(private readonly service: SyncService) {}

  @Post('push')
  push(@CurrentUser() user: { sub: string }, @Body() dto: PushDto) {
    return this.service.push(user.sub, dto.changes);
  }

  @Get('pull')
  pull(@CurrentUser() user: { sub: string }, @Query() query: PullQueryDto) {
    return this.service.pull(user.sub, query.since ?? 0, query.collection);
  }
}

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SyncRecord.name, schema: SyncRecordSchema },
      { name: SyncCounter.name, schema: SyncCounterSchema },
    ]),
  ],
  controllers: [SyncController],
  providers: [SyncService],
})
export class SyncModule {}
