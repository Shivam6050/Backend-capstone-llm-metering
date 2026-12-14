import { Router, Response, NextFunction } from 'express';
import { randomBytes, createHash } from 'crypto';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { attempts, runtimeReport } from '../services/runtimeUsage';
import { prisma } from '../db';
import {
  requireUserAuth,
  UserAuthenticatedRequest,
} from '../middleware/authMiddleware';

export const workspaces = Router();
// Public operational status contains no counts, user identities or credentials.
workspaces.get('/status', async (_req, res) => {
  try {
    if ((process.env.JWT_SECRET?.length ?? 0) < 32) throw Error('unconfigured');
    await prisma.$queryRaw`SELECT w.id FROM "WorkSpace" w
      JOIN "WorkSeat" s ON s."spaceId" = w.id JOIN "WorkEvent" e ON e."spaceId" = w.id
      JOIN "WorkCollector" c ON c."spaceId" = w.id
      JOIN "RuntimeAttempt" r ON r."spaceId" = w.id AND r."apiUsdMicros" IS NULL LIMIT 0`;
    res.set('Cache-Control','public, s-maxage=30').json({ready:true});
  } catch {
    res.set('Cache-Control','no-store').status(503).json({ready:false});
  }
});
workspaces.use(requireUserAuth);
workspaces.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
type Handler = (
  req: UserAuthenticatedRequest,
  res: Response,
) => Promise<unknown>;
function route(handler: Handler) {
  return (req: UserAuthenticatedRequest, res: Response, next: NextFunction) => {
    handler(req, res).catch((error) => {
      if (error instanceof z.ZodError)
        return res
          .status(400)
          .json({ message: 'Check the event fields, dates and token counts.' });
      next(error);
    });
  };
}
const label = z.string().trim().min(1).max(100);
const tokens = z.number().int().min(0).max(2_000_000_000);
const record = z
  .object({
    id: z.string().min(1).max(220),
    time: z.iso.datetime({ offset: true }),
    provider: label,
    model: label,
    source: z.enum(['Claude Code', 'Codex CLI', 'Usage export']),
    task: label,
    input: tokens,
    output: tokens,
    cached: tokens,
    usd: z.number().min(0).max(1_000_000).nullable(),
    signal: z.enum([
      'unreviewed',
      'reviewed',
      'repeated',
      'long-context',
      'vague',
    ]),
  })
  .strict()
  .refine((r) => r.cached <= r.input);
const digest = (code: string) =>
  createHash('sha256').update(code).digest('hex');

async function access(spaceId: string, userId: string) {
  const space = await prisma.workSpace.findFirst({
    where: {
      id: spaceId,
      OR: [{ ownerId: userId }, { seats: { some: { userId } } }],
    },
    include: { seats: { where: { userId }, select: { label: true } } },
  });
  if (!space) return null;
  return {
    owner: space.ownerId === userId,
    team:
      space.seats[0]?.label ??
      (space.personal ? 'Personal' : 'Workspace owner'),
    personal: space.personal,
  };
}

workspaces.get(
  '/',
  route(async (req, res) => {
    const userId = req.user!.userId;
    await prisma.workSpace.upsert({
      where: { id: 'personal-' + userId },
      update: {},
      create: {
        id: 'personal-' + userId,
        ownerId: userId,
        name: 'Personal workspace',
        personal: true,
      },
    });
    const list = await prisma.workSpace.findMany({
      where: { OR: [{ ownerId: userId }, { seats: { some: { userId } } }] },
      orderBy: [{ personal: 'desc' }, { name: 'asc' }],
    });
    res.json(
      list.map((s) => ({
        id: s.id,
        name: s.name,
        personal: s.personal,
        owner: s.ownerId === userId,
      })),
    );
  }),
);
workspaces.post(
  '/',
  route(async (req, res) => {
    const { name } = z.object({ name: label }).parse(req.body);
    const space = await prisma.workSpace.create({
      data: { name, ownerId: req.user!.userId },
    });
    res.status(201).json({ id: space.id });
  }),
);
workspaces.post(
  '/join',
  route(async (req, res) => {
    const { code } = z
      .object({ code: z.string().regex(/^[a-f0-9]{40}$/) })
      .parse(req.body);
    const inviteHash = digest(code);
    const seat = await prisma.workSeat.findUnique({
      where: { inviteHash },
      include: { space: { select: { ownerId: true } } },
    });
    const userId = req.user!.userId;
    if (!seat || seat.expiresAt <= new Date())
      return res
        .status(404)
        .json({ message: 'Invite is expired or unavailable.' });
    if (seat.space.ownerId === userId)
      return res
        .status(409)
        .json({ message: 'You already own this workspace.' });
    try {
      const result = await prisma.workSeat.updateMany({
        where: {
          id: seat.id,
          inviteHash,
          userId: null,
          expiresAt: { gt: new Date() },
        },
        data: { userId, inviteHash: null },
      });
      if (!result.count)
        return res
          .status(409)
          .json({ message: 'Invite has already been redeemed.' });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002')
        return res
          .status(409)
          .json({ message: 'You already belong to this workspace.' });
      throw e;
    }
    res.json({ id: seat.spaceId });
  }),
);
workspaces.post(
  '/:space/invites',
  route(async (req, res) => {
    const { team } = z.object({ team: label }).parse(req.body);
    const space = await access(req.params.space, req.user!.userId);
    if (!space?.owner || space.personal) return res.sendStatus(403);
    const code = randomBytes(20).toString('hex');
    await prisma.workSeat.create({
      data: {
        spaceId: req.params.space,
        label: team,
        inviteHash: digest(code),
        expiresAt: new Date(Date.now() + 7 * 86400000),
      },
    });
    res.status(201).json({ code });
  }),
);
workspaces.get(
  '/:space/seats',
  route(async (req, res) => {
    if (!(await access(req.params.space, req.user!.userId))?.owner)
      return res.sendStatus(403);
    res.json(
      await prisma.workSeat.findMany({
        where: { spaceId: req.params.space },
        select: {
          id: true,
          label: true,
          expiresAt: true,
          member: { select: { name: true } },
        },
      }),
    );
  }),
);
workspaces.delete(
  '/:space/seats/:seat',
  route(async (req, res) => {
    if (!(await access(req.params.space, req.user!.userId))?.owner)
      return res.sendStatus(403);
    await prisma.$transaction(async (tx) => {
      const seat = await tx.workSeat.findFirst({
        where: { id: req.params.seat, spaceId: req.params.space },
      });
      if (!seat) return;
      if (seat.userId) {
        await tx.browserKey.deleteMany({ where: { spaceId: seat.spaceId, userId: seat.userId } });
        await tx.workCollector.deleteMany({
          where: { spaceId: seat.spaceId, userId: seat.userId },
        });
      }
      await tx.workSeat.delete({ where: { id: seat.id } });
    });
    res.sendStatus(204);
  }),
);
workspaces.post(
  '/:space/events',
  route(async (req, res) => {
    const user = req.user!;
    const membership = await access(req.params.space, user.userId);
    if (!membership) return res.sendStatus(403);
    const result = await writeEvents(
      req.params.space,
      user,
      membership.team,
      req.body,
    );
    res.json({ added: result.count });
  }),
);
workspaces.get(
  '/:space/events',
  route(async (req, res) => {
    const membership = await access(req.params.space, req.user!.userId);
    if (!membership) return res.sendStatus(403);
    const { from, to, after } = z
      .object({
        from: z.iso.datetime(),
        to: z.iso.datetime(),
        after: z.string().max(100).optional(),
      })
      .parse(req.query);
    const span = Date.parse(to) - Date.parse(from);
    if (span <= 0 || span > 366 * 86400000)
      return res
        .status(400)
        .json({ message: 'Select up to one calendar year.' });
    const rows = await prisma.workEvent.findMany({
      where: {
        spaceId: req.params.space,
        ...(!membership.owner && { actorId: req.user!.userId }),
        time: { gte: new Date(from), lt: new Date(to) },
        ...(after && { id: { gt: after } }),
      },
      orderBy: { id: 'asc' },
      take: 501,
    });
    const page = rows.slice(0, 500);
    res.json({
      rows: page.map(({ spaceId, eventKey, ...row }) => row),
      after: rows.length > 500 ? page[499].id : null,
    });
  }),
);

async function writeEvents(
  spaceId: string,
  user: { userId: string; name: string },
  team: string,
  body: unknown,
) {
  const rows = z.array(record).min(1).max(100).parse(body);
  const result = await prisma.workEvent.createMany({
    skipDuplicates: true,
    data: rows.map(({ id, time, ...r }) => ({
      ...r,
      eventKey: id,
      time: new Date(time),
      spaceId,
      actorId: user.userId,
      person: user.name,
      team,
    })),
  });
  return result;
}

workspaces.post(
  '/:space/collector',
  route(async (req, res) => {
    const spaceId = req.params.space,
      userId = req.user!.userId;
    if (!(await access(spaceId, userId))) return res.sendStatus(403);
    const key = 'lmw_' + randomBytes(32).toString('hex'),
      keyHash = digest(key);
    await prisma.workCollector.upsert({
      where: { spaceId_userId: { spaceId, userId } },
      create: { spaceId, userId, keyHash },
      update: { keyHash },
    });
    res.status(201).json({ key });
  }),
);
workspaces.delete(
  '/:space/collector',
  route(async (req, res) => {
    await prisma.workCollector.deleteMany({
      where: { spaceId: req.params.space, userId: req.user!.userId },
    });
    res.sendStatus(204);
  }),
);
export const collectorRouter = Router();
// Each collector key is scoped to its owner and workspace at write time.
collectorRouter.post(['/', '/runtime'], route(async (req, res) => {
  const key = req.get('Authorization')?.replace(/^Bearer /, '');
  if (!key || !/^lmw_[a-f0-9]{64}$/.test(key)) return res.sendStatus(401);
  const collector = await prisma.workCollector.findUnique({
    where: { keyHash: digest(key) }, include: { user: { select: { name: true } } },
  });
  if (!collector) return res.sendStatus(401);
  const {spaceId,userId} = collector;
  const membership = await access(spaceId,userId);
  if (!membership) return res.sendStatus(403);
  if (req.path.replace(/\/$/,'') === '/runtime') {
    const rows = attempts.parse(req.body);
    const result = await prisma.runtimeAttempt.createMany({skipDuplicates:true,
      data:rows.map(r=>({...r, time:new Date(r.time),spaceId,actorId:userId, person:collector.user.name,team:membership.team}))});
    return res.json({added:result.count});
  }
  const result = await writeEvents(spaceId,{userId,name:collector.user.name},membership.team,req.body);
  res.json({added:result.count});
}));
workspaces.get('/:space/runtime',route(async(req,res)=>{
  const id=req.user!.userId, membership=await access(req.params.space,id);
  if(!membership)return res.sendStatus(403);
  const q=z.object({from:z.iso.datetime(),to:z.iso.datetime(),period:z.enum(['Hour','Day','Month','Year'])}).parse(req.query);
  const from=new Date(q.from),to=new Date(q.to);
  if(+to<=+from || +to-+from>366*86400000)return res.sendStatus(400);
  res.json(await runtimeReport(req.params.space,membership.owner?null:id,from,to,q.period));
}));

workspaces.post('/:space/browser-key', route(async (req, res) => {
  const spaceId = req.params.space, userId = req.user!.userId;
  if (!(await access(spaceId, userId))) return res.sendStatus(403);
  const key = 'lmb_' + randomBytes(32).toString('hex');
  const keyHash = digest(key);
  await prisma.browserKey.upsert({
    where: { spaceId_userId: { spaceId, userId } },
    create: { spaceId, userId, keyHash }, update: { keyHash },
  });
  res.status(201).json({ key });
}));
workspaces.delete('/:space/browser-key', route(async (req, res) => {
  await prisma.browserKey.deleteMany({ where: { spaceId: req.params.space, userId: req.user!.userId } });
  res.sendStatus(204);
}));

const browserRecord = z.object({
  eventId: z.uuid(), time: z.iso.datetime(), provider: z.enum(['ChatGPT', 'Claude']),
  characters: z.number().int().min(1).max(4_000_000),
}).strict();

collectorRouter.post('/browser', route(async (req, res) => {
  const match = /^Bearer (lmb_[a-f0-9]{64})$/.exec(req.get('Authorization') || '');
  if (!match) return res.sendStatus(401);
  const credential = await prisma.browserKey.findUnique({
    where: { keyHash: digest(match[1]) }, include: { user: { select: { name: true } } },
  });
  if (!credential) return res.sendStatus(401);
  const { spaceId, userId: actorId } = credential;
  const membership = await access(spaceId, actorId);
  if (!membership) return res.sendStatus(403);
  const rows = z.array(browserRecord).min(1).max(100).parse(req.body);
  const result = await prisma.browserPrompt.createMany({
    data: rows.map(row => ({ ...row, time: new Date(row.time), spaceId, actorId,
      person: credential.user.name, team: membership.team })),
    skipDuplicates: true,
  });
  res.json({ added: result.count });
}));

workspaces.get('/:space/browser-activity', route(async (req, res) => {
  const spaceId = req.params.space, actorId = req.user!.userId;
  const membership = await access(spaceId, actorId);
  if (!membership) return res.sendStatus(403);
  const { from, to } = z.object({ from: z.iso.datetime(), to: z.iso.datetime() }).parse(req.query);
  const duration = Date.parse(to) - Date.parse(from);
  if (duration <= 0 || duration > 366 * 86400_000) return res.sendStatus(400);
  const bucket = duration <= 3600_000
    ? Prisma.sql`date_bin(interval '5 minutes', "time", timestamp '2000-01-01')`
    : Prisma.sql`date_trunc(${duration <= 86400_000 ? 'hour' : duration <= 31 * 86400_000 ? 'day' : 'month'}::text, "time")`;
  const [groups, trend] = await Promise.all([prisma.browserPrompt.groupBy({
    by: ['actorId', 'person', 'team', 'provider'],
    where: { spaceId, ...(!membership.owner && { actorId }), time: { gte: new Date(from), lt: new Date(to) } },
    _count: true, _sum: { characters: true }, _max: { time: true },
    orderBy: [{ person: 'asc' }, { provider: 'asc' }],
  }), prisma.$queryRaw<{ bucket: Date; prompts: number }[]>`
    SELECT ${bucket} AS bucket, COUNT(*)::integer AS prompts FROM "BrowserPrompt"
    WHERE "spaceId" = ${spaceId} AND "time" >= (${new Date(from)}::timestamptz AT TIME ZONE 'UTC') AND "time" < (${new Date(to)}::timestamptz AT TIME ZONE 'UTC')
    ${membership.owner ? Prisma.empty : Prisma.sql`AND "actorId" = ${actorId}`}
    GROUP BY bucket ORDER BY bucket
  `]);
  res.json({ groups: groups.map(g => ({ actorId: g.actorId, person: g.person, team: g.team,
    provider: g.provider, prompts: g._count, characters: g._sum.characters, last: g._max.time })), trend });
}));
