// The native driver handles atomic bulk ingestion and reporting pipelines.
import { MongoClient, MongoBulkWriteError, Document } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from './db';

let client: MongoClient | undefined;
export function database() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw Error('MONGODB_URI is required.');
  client ??= new MongoClient(uri, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 10000,
  });
  return client.db();
}

export async function insertNew(collection: string, rows: Document[]) {
  try {
    const result = await database()
      .collection<{ _id: string }>(collection)
      .insertMany(
        rows.map((row) => ({ ...row, _id: randomUUID() })),
        { ordered: false },
      );
    return { count: result.insertedCount };
  } catch (err) {
    if (
      err instanceof MongoBulkWriteError &&
      err.code === 11000 &&
      !err.result.getWriteConcernError() &&
      err.result.getWriteErrors().every((e) => e.code === 11000)
    ) {
      return { count: err.result.insertedCount };
    }
    throw err;
  }
}

// MongoDB aborts a transaction on write conflict. Retry the entire unit of
// work so quota and idempotency decisions observe the winning writer.
export async function billingTransaction<T>(
  run: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(run, { timeout: 30000 });
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2034' ||
        attempt >= 7
      )
        throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, Math.random() * Math.min(500, 10 * 2 ** attempt)),
      );
    }
  }
}

export function utcBucket(period: 'Hour' | 'Day' | 'Month' | 'Year') {
  const unit = (
    { Hour: 'minute', Day: 'hour', Month: 'day', Year: 'month' } as const
  )[period];
  return {
    $dateTrunc: {
      date: '$time',
      unit,
      binSize: period === 'Hour' ? 5 : 1,
      timezone: 'UTC',
    },
  };
}
