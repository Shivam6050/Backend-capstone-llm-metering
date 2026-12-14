import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';

const count = z.number().int().min(0).max(2_000_000_000).nullable();
export const attempts = z
  .array(
    z
      .object({
        source: z.enum(['Codex runtime', 'Claude Code']),
        eventId: z.string().regex(/^[a-f0-9-]{32,64}$/),
        turnId: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .nullable(),
        time: z.iso.datetime(),
        model: z.string().trim().min(1).max(100),
        status: z.enum(['completed', 'failed', 'cancelled']),
        input: count,
        output: count,
        cacheRead: count,
        cacheWrite: count,
        reasoning: count,
        apiUsdMicros: count.optional(),
      })
      .strict()
      .refine(
        (v) =>
          (v.input === null) === (v.output === null) &&
          (v.input === null
            ? v.cacheRead === null &&
              v.cacheWrite === null &&
              v.reasoning === null
            : (v.cacheRead ?? 0) + (v.cacheWrite ?? 0) <= v.input &&
              (v.reasoning ?? 0) <= v.output!),
      ),
  )
  .min(1)
  .max(100);

export async function runtimeReport(
  spaceId: string,
  member: string | null,
  from: Date,
  to: Date,
  period: 'Hour' | 'Day' | 'Month' | 'Year',
) {
  const where = Prisma.sql`FROM "RuntimeAttempt" WHERE "spaceId" = ${spaceId} AND time >= (${from}::timestamptz AT TIME ZONE 'UTC') AND time < (${to}::timestamptz AT TIME ZONE 'UTC')
    ${member === null ? Prisma.empty : Prisma.sql`AND "actorId" = ${member}`}`;
  const bucket =
    period === 'Hour'
      ? Prisma.sql`date_bin(interval '5 minutes', time, timestamp '2000-01-01')`
      : Prisma.sql`date_trunc(${period === 'Day' ? 'hour' : period === 'Month' ? 'day' : 'month'}::text,time)`;
  const measures = Prisma.sql`COUNT(*)::integer AS requests, COUNT(input)::integer AS measured,
    SUM(input)::float8 AS input, SUM(output)::float8 AS output, SUM("cacheRead")::float8 AS "cacheRead",
    SUM("cacheWrite")::float8 AS "cacheWrite", SUM(reasoning)::float8 AS reasoning, SUM("apiUsdMicros")::float8 / 1000000 AS "apiEstimate",COUNT("apiUsdMicros")::integer AS priced`;
  const [summary, trend, people, turns] = await prisma.$transaction(
    [
      prisma.$queryRaw`SELECT ${measures}, COUNT(DISTINCT ("actorId",source,"turnId")) FILTER (WHERE "turnId" IS NOT NULL)::integer AS turns ${where}`,
      prisma.$queryRaw`SELECT ${bucket} AS time,SUM(input)::float8 AS input,SUM(output)::float8 AS output ${where} AND input IS NOT NULL GROUP BY 1 ORDER BY 1`,
      prisma.$queryRaw`SELECT person, team, source, model, ${measures} ${where}
      GROUP BY "actorId",person,team,source,model ORDER BY SUM(input::bigint+output) DESC NULLS LAST, person, model LIMIT 50`,
      prisma.$queryRaw`SELECT person,source,"turnId",MAX(time) AS time,${measures},COUNT(*) FILTER (WHERE status != 'completed')::integer AS interrupted
      ${where} GROUP BY "actorId",person,source,"turnId", CASE WHEN "turnId" IS NULL THEN "eventId" ELSE '' END
      ORDER BY MAX(time) DESC LIMIT 30`,
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  return { summary: (summary as unknown[])[0], trend, people, turns };
}
