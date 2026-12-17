import { Document } from 'mongodb';
import { database, utcBucket } from '../mongo';
import { z } from 'zod';

const count = z.number().int().min(0).max(2_000_000_000).nullable();
export const attempts = z
  .array(
    z
      .object({
        source: z.enum(['Codex runtime', 'Claude Code']),
        eventId: z.string().regex(/^[a-f0-9-]{32,64}$/),
        requestHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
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
  const fields = [
    'input',
    'output',
    'cacheRead',
    'cacheWrite',
    'reasoning',
    'apiUsdMicros',
  ];
  const sums: Document = { requests: { $sum: 1 } };
  const projection: Document = {
    _id: 0,
    requests: 1,
    measured: '$n_input',
    priced: '$n_apiUsdMicros',
  };
  const empty: Document = { requests: 0, measured: 0, priced: 0, turns: 0 };
  for (const field of fields) {
    sums[field] = { $sum: '$' + field };
    sums['n_' + field] = {
      $sum: { $cond: [{ $isNumber: '$' + field }, 1, 0] },
    };
    const name = field === 'apiUsdMicros' ? 'apiEstimate' : field;
    projection[name] = {
      $cond: [
        { $gt: ['$n_' + field, 0] },
        field === 'apiUsdMicros'
          ? { $divide: ['$' + field, 1000000] }
          : '$' + field,
        null,
      ],
    };
    empty[name] = null;
  }
  const turnKey = { actor: '$actorId', source: '$source', turn: '$turnId' };
  const [report] = await database()
    .collection('RuntimeAttempt')
    .aggregate([
      {
        $match: {
          spaceId,
          ...(member !== null && { actorId: member }),
          time: { $gte: from, $lt: to },
        },
      },
      {
        $facet: {
          totals: [
            { $group: { _id: null, ...sums } },
            { $project: projection },
          ],
          uniqueTurns: [
            { $match: { turnId: { $type: 'string' } } },
            { $group: { _id: turnKey } },
            { $count: 'count' },
          ],
          trend: [
            { $match: { input: { $type: 'number' } } },
            {
              $group: {
                _id: utcBucket(period),
                input: { $sum: '$input' },
                output: { $sum: '$output' },
              },
            },
            { $sort: { _id: 1 } },
            { $project: { _id: 0, time: '$_id', input: 1, output: 1 } },
          ],
          people: [
            {
              $group: {
                _id: {
                  actor: '$actorId',
                  person: '$person',
                  team: '$team',
                  source: '$source',
                  model: '$model',
                },
                ...sums,
              },
            },
            {
              $project: {
                ...projection,
                person: '$_id.person',
                team: '$_id.team',
                source: '$_id.source',
                model: '$_id.model',
                rank: {
                  $cond: [
                    { $gt: ['$n_input', 0] },
                    { $add: ['$input', '$output'] },
                    -1,
                  ],
                },
              },
            },
            { $sort: { rank: -1, person: 1, model: 1 } },
            { $limit: 50 },
            { $unset: 'rank' },
          ],
          turns: [
            {
              $group: {
                _id: {
                  ...turnKey,
                  person: '$person',
                  fallback: {
                    $cond: [
                      { $eq: [{ $ifNull: ['$turnId', null] }, null] },
                      '$eventId',
                      '',
                    ],
                  },
                },
                time: { $max: '$time' },
                interrupted: {
                  $sum: { $cond: [{ $ne: ['$status', 'completed'] }, 1, 0] },
                },
                ...sums,
              },
            },
            { $sort: { time: -1 } },
            { $limit: 30 },
            {
              $project: {
                ...projection,
                time: 1,
                interrupted: 1,
                person: '$_id.person',
                source: '$_id.source',
                turnId: { $ifNull: ['$_id.turn', null] },
              },
            },
          ],
        },
      },
    ])
    .toArray();
  return {
    summary: {
      ...empty,
      ...report.totals[0],
      turns: report.uniqueTurns[0]?.count ?? 0,
    },
    trend: report.trend,
    people: report.people,
    turns: report.turns,
  };
}
