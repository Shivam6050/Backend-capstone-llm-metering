import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/db';
import { hashPassword } from '../src/services/authService';
import { tenantCredentials } from './tenantCredentials';

describe('shared analytics workspaces', () => {
  const ids = ['analytics-owner', 'analytics-member', 'analytics-other'];
  const [owner, member, other] = ids;
  const row = {
    id: 'event-1',
    time: '2026-01-01T12:00:00.000Z',
    provider: 'Anthropic',
    model: 'sonnet',
    task: 'Design',
    source: 'Claude Code',
    input: 100,
    output: 10,
    cached: 40,
    usd: null,
    signal: 'reviewed',
  };
  const base = '/api/v1/workspaces';
  beforeAll(async () => {
    await prisma.user.createMany({
      data: ids.map((id) => ({
        id,
        name: id,
        email: id + '@test.example',
        passwordHash: 'fixture',
      })),
    });
  });
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });
  it('restores the same account ID after a browser refresh', async () => {
    const session = await request(app).get('/api/v1/auth/me').set('Authorization', tenantCredentials(owner));
    expect(session.body.user).toMatchObject({ id: owner, userId: owner });
  });
  it('attributes activity to the signed-in member, scopes reads, and revokes collector access', async () => {
    const personal = await request(app)
      .get(base)
      .set('Authorization', tenantCredentials(owner));
    expect(personal.body[0].personal).toBe(true);
    const s = await request(app)
      .post(base)
      .set('Authorization', tenantCredentials(owner))
      .send({ name: 'Research lab' });
    expect(s.status).toBe(201);
    const url = base + '/' + s.body.id;
    const invite = await request(app)
      .post(url + '/invites')
      .set('Authorization', tenantCredentials(owner))
      .send({ team: 'Design' });
    const join = (user: string) =>
      request(app)
        .post(base + '/join')
        .set('Authorization', tenantCredentials(user))
        .send({ code: invite.body.code });
    expect((await join(member)).status).toBe(200);
    expect((await join(other)).status).toBe(404);
    const add = (id: string, body: unknown) =>
      request(app)
        .post(url + '/events')
        .set('Authorization', tenantCredentials(id))
        .send([body]);
    expect((await add(owner, row)).body.added).toBe(1);
    expect((await add(member, row)).body.added).toBe(1);
    expect((await add(member, row)).body.added).toBe(0);
    expect((await add(member, { ...row, prompt: 'raw' })).status).toBe(400);
    expect((await add(other, row)).status).toBe(403);
    const read = (id: string) =>
      request(app)
        .get(url + '/events')
        .query({
          from: '2026-01-01T00:00:00.000Z',
          to: '2026-01-02T00:00:00.000Z',
        })
        .set('Authorization', tenantCredentials(id));
    expect((await read(owner)).body.rows).toHaveLength(2);
    expect((await read(member)).body.rows).toMatchObject([
      { person: member, team: 'Design' },
    ]);
    expect((await read(other)).status).toBe(403);
    const secret = await request(app)
      .post(url + '/collector')
      .set('Authorization', tenantCredentials(member));
    const collect = () =>
      request(app)
        .post('/api/v1/collect')
        .set('Authorization', 'Bearer ' + secret.body.key)
        .send([{ ...row, id: 'automatic' }]);
    expect((await collect()).body.added).toBe(1);
    expect(
      (
        await request(app)
          .get(base)
          .set('Authorization', 'Bearer ' + secret.body.key)
      ).status,
    ).toBe(401);
    const browser = await request(app).post(url + '/browser-key').set('Authorization', tenantCredentials(member));
    const origin = 'chrome-extension://eocaopiekmfdkejjeepgpfbbhiogbail';
    const browserEvent = { eventId: '3edb63da-54fe-44f1-848f-1ec72381f543', time: row.time, provider: 'Claude', characters: 72 };
    const upload = (key = browser.body.key, data = browserEvent, site = origin) => request(app)
      .post('/api/v1/collect/browser').set('Origin',site).set('Authorization','Bearer ' + key).send([data]);
    expect(browser.status).toBe(201);
    expect((await upload()).body.added).toBe(1);
    expect((await upload()).body.added).toBe(0);
    expect((await upload(secret.body.key)).status).toBe(401);
    expect((await upload(undefined, browserEvent, 'https://other.example')).status).toBe(403);
    expect((await upload(undefined, { ...browserEvent, prompt: 'private' } as typeof browserEvent)).status).toBe(400);
    const activity = (user: string) => request(app).get(url + '/browser-activity')
      .query({ from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' })
      .set('Authorization', tenantCredentials(user));
    for (const user of [member, owner]) expect((await activity(user)).body.groups).toMatchObject([
      { person: member, team: 'Design', provider: 'Claude', prompts: 1, characters: 72 },
    ]);
    expect((await activity(member)).body.trend).toEqual([{ bucket: row.time, prompts: 1 }]);
    expect((await activity(other)).status).toBe(403);
    expect((await read(owner)).body.rows).toHaveLength(3);
    const seats = await request(app)
      .get(url + '/seats')
      .set('Authorization', tenantCredentials(owner));
    expect(
      (
        await request(app)
          .delete(url + '/seats/' + seats.body[0].id)
          .set('Authorization', tenantCredentials(owner))
      ).status,
    ).toBe(204);
    expect((await collect()).status).toBe(401);
    expect((await upload()).status).toBe(401);
    expect((await read(member)).status).toBe(403);
    expect((await read(owner)).body.rows).toHaveLength(3);
  });
  it('keeps legacy imports idempotent and stores a second provider using the same event ID', async () => {
    const spaceId = 'personal-' + owner;
    await request(app).get(base).set('Authorization', tenantCredentials(owner));
    const { id, ...fields } = row;
    const legacy = { ...fields, source: 'Usage export', provider: 'Anthropic' };
    await prisma.workEvent.create({ data: { ...legacy, time: new Date(row.time), eventKey: id,
      spaceId, actorId: owner, team: 'Personal', person: owner } });
    const send = (events: object[]) => request(app).post(base + '/' + spaceId + '/events')
      .set('Authorization', tenantCredentials(owner)).send(events);
    const first = { ...legacy, id };
    const other = { ...first, provider: 'OpenAI' };
    expect((await send([first, other])).body.added).toBe(1);
    expect((await send([first, other])).body.added).toBe(0);
    expect((await send([{ ...other, output: 99 }])).status).toBe(409);
  });

  it('removes a departing account’s billing identity and its runtime rows in shared workspaces', async () => {
    const id = 'departing-member';
    const email = id + '@example.test';
    const password = 'Fixture-password-123';
    const spaceId = 'personal-' + owner;
    const row = { spaceId, source: 'Codex runtime', eventId: 'retention-test', time: new Date(),
      person: 'QA member', team: 'QA', model: 'fixture', status: 'completed' };
    try {
      await prisma.user.create({ data: { id, name: id, email, passwordHash: await hashPassword(password) } });
      await prisma.tenant.create({ data: { id, name: id, email, planId: 'Free' } });
      await request(app).get(base).set('Authorization', tenantCredentials(owner)).expect(200);
      await prisma.runtimeAttempt.createMany({ data: [id, owner].map(actorId => ({ ...row, actorId })) });
      await request(app).delete('/api/v1/auth/account').set('Authorization', tenantCredentials(id))
        .send({ password }).expect(200);
      expect(await prisma.tenant.count({ where: { email } })).toBe(0);
      expect(await prisma.runtimeAttempt.count({ where: { actorId: id } })).toBe(0);
      expect(await prisma.runtimeAttempt.count({ where: { spaceId, actorId: owner, eventId: row.eventId } })).toBe(1);
    } finally {
      await prisma.runtimeAttempt.deleteMany({ where: { spaceId, eventId: row.eventId } });
      await prisma.tenant.deleteMany({ where: { id } });
      await prisma.user.deleteMany({ where: { id } });
    }
  });

});
