import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/db';
import { tenantCredentials } from './tenantCredentials';
import { exchangePreview } from '../client/src/analytics/history/exchange';

const base = '/api/v1/workspaces',
  owner = 'runtime-owner',
  member = 'runtime-member',
  other = 'runtime-outsider';
const space = 'runtime-test-space',
  time = '2026-12-13T12:10:00.000Z';
const row = {
  eventId: 'a'.repeat(32),
  turnId: 'b'.repeat(64),
  time,
  model: 'example',
  source: 'Codex runtime',
  status: 'completed',
  input: 100,
  output: 50,
  cacheRead: 10,
  cacheWrite: null,
  reasoning: 5,
};
beforeAll(async () => {
  await prisma.user.createMany({
    data: [owner, member, other].map((id) => ({
      id,
      name: id,
      email: id + '@fixtures.example',
      passwordHash: 'fixture',
    })),
  });
  await prisma.workSpace.create({
    data: { id: space, ownerId: owner, name: 'Runtime test' },
  });
  await prisma.workSeat.create({
    data: {
      spaceId: space,
      label: 'Design',
      userId: member,
      expiresAt: new Date(),
    },
  });
});
afterAll(async () => {
  await prisma.user.deleteMany({
    where: { id: { in: [owner, member, other] } },
  });
  await prisma.$disconnect();
});
it('tracks attempts independently from turns, preserves missing usage and filters member reports', async () => {
  const issue = async (id: string) =>
    (
      await request(app)
        .post(base + '/' + space + '/collector')
        .set('Authorization', tenantCredentials(id))
    ).body.key;
  const key = await issue(member),
    ownerKey = await issue(owner);
  const post = (key: string, rows: unknown[]) =>
    request(app)
      .post('/api/v1/collect/runtime')
      .set('Authorization', 'Bearer ' + key)
      .send(rows);
  const read = (id: string) =>
    request(app)
      .get(base + '/' + space + '/runtime')
      .set('Authorization', tenantCredentials(id))
      .query({
        from: '2026-12-13T12:00:00.000Z',
        to: '2026-12-13T13:00:00.000Z',
        period: 'Hour',
      });
  expect(
    (
      await post(key, [
        row,
        {
          ...row,
          eventId: 'c'.repeat(32),
          status: 'failed',
          input: null,
          output: null,
          cacheRead: null,
          reasoning: null,
        },
      ])
    ).body.added,
  ).toBe(2);
  expect((await post(key, [row])).body.added).toBe(0);
  expect((await post(key, [{ ...row, prompt: 'private' }])).status).toBe(400);
  expect((await post(key, [{ ...row, cacheWrite: 99 }])).status).toBe(400);
  expect(
    (
      await post(ownerKey, [
        { ...row, source: 'Claude Code', apiUsdMicros: 100, turnId: null },
      ])
    ).body.added,
  ).toBe(1);
  const report = (await read(member)).body;
  expect(report.summary).toMatchObject({
    requests: 2,
    measured: 1,
    turns: 1,
    input: 100,
    output: 50,
    cacheRead: 10,
    reasoning: 5,
    apiEstimate: null,
  });
  expect(report.people).toMatchObject([
    { person: member, team: 'Design', requests: 2 },
  ]);
  expect(report.turns).toMatchObject([
    { turnId: row.turnId, requests: 2, interrupted: 1 },
  ]);
  expect(report.trend).toEqual([{ time, input: 100, output: 50 }]);
  expect((await read(owner)).body.summary).toMatchObject({
    requests: 3,
    measured: 2,
    turns: 1,
    priced: 1,
    apiEstimate: 0.0001,
  });
  const overview = (id: string) => request(app).get(base + '/' + space + '/events')
    .set('Authorization', tenantCredentials(id)).query({ feed: 'runtime',
      from: '2026-12-13T12:00:00.000Z', to: '2026-12-13T13:00:00.000Z' });
  expect((await overview(member)).body.rows).toMatchObject([{ runtime: true, input: 100, output: 50, person: member }]);
  expect((await overview(owner)).body.rows).toHaveLength(2);
  expect((await overview(other)).status).toBe(403);
  expect((await read(other)).status).toBe(403);
  await request(app)
    .delete(base + '/' + space + '/collector')
    .set('Authorization', tenantCredentials(member));
  expect((await post(key, [row])).status).toBe(401);
});
it('previews selected text without persisting or putting content in the review URL', async () => {
  const call = await request(app)
    .post('/api/v1/native/mcp')
    .send({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'preview_selected_exchange',
        arguments: { provider: 'Claude', prompt: 'hello', reply: 'world' },
      },
    });
  const text = call.body.result.content[0].text,
    url = new URL(text.split(' ').pop());
  expect(url.href).not.toContain('hello');
  expect(url.href).not.toContain('world');
  const rows = exchangePreview(url.hash);
  expect(rows).toMatchObject([
    { collection: 'exchange', provider: 'Claude', input: 1, output: 0 },
    { collection: 'exchange', provider: 'Claude', input: 0, output: 1 },
  ]);
  expect(exchangePreview(url.hash.replace('input=1', 'input=-5'))).toBeNull();
  expect(exchangePreview(url.hash)).toEqual(rows);
});
