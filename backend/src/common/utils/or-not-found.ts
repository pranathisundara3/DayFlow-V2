import { NotFoundException } from '@nestjs/common';

export async function orNotFound<T>(query: PromiseLike<T | null>, what = 'Resource'): Promise<T> {
  const doc = await query;
  if (!doc) throw new NotFoundException(`${what} not found`);
  return doc;
}
