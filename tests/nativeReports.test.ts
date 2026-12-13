import { beforeAll, afterAll, afterEach, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/db';
import { fetchNativeReport, yesterday } from '../src/services/nativeReports';
import { tenantCredentials } from './tenantCredentials';

const base = '/api/v1/native',
  day = yesterday(),
  start = Date.parse(day) / 1000;
const owner = 'native-report-owner',
  outsider = 'native-report-outsider',
  spaceId = 'native-report-space';
const first = {
  start_time: start,
  end_time: start + 86400,
  user_id: null,
  actor: null,
  totals: {
    credits: 8,
    cost_usd: null,
    estimated_cost_usd: 5,
    uncached_text_input_tokens: 10,
    cached_text_input_tokens: 2,
    text_output_tokens: 0,
  },
  clients: [{ cost_usd: 15 }],
};
const response = (data: unknown[], next: string | null = null) =>
  new Response(JSON.stringify({ data, has_more: !!next, next_page: next }));
beforeAll(async () => {
  await prisma.user.createMany({
    data: [owner, outsider].map((id) => ({
      id,
      name: id,
      email: id + '@test.example',
      passwordHash: 'fixture',
    })),
  });
  await prisma.workSpace.create({
    data: { id: spaceId, name: 'Test', ownerId: owner },
  });
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: [owner, outsider] } } });
  await prisma.$disconnect();
});
it('keeps credits, omitted tokens and real zero distinct; ignores nested double counts', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL) =>
      url.searchParams.has('group')
        ? response([first])
        : url.searchParams.has('page')
          ? response([
              {
                ...first,
                user_id: 'second',
                totals: { credits: null, cost_usd: 0 },
              },
            ])
          : response([{ ...first, user_id: 'first' }], 'two'),
    ),
  );
  const report = await fetchNativeReport(
    'chatgpt',
    'workspace',
    'fixture',
    day,
  );
  expect(report.summary).toMatchObject({
    input: 12,
    output: 0,
    usd: null,
    credits: '8',
  });
  expect(report.people[1]).toMatchObject({
    input: null,
    cached: null,
    output: null,
    usd: '0',
    credits: null,
  });
});
it('joins Claude by identity and preserves fractional-cent provider costs', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL) => {
      const actor = url.searchParams.has('group_by[]')
        ? {
            type: 'user_actor',
            user_id: 'u1',
            email_address: 'member@test.example',
          }
        : null;
      return response([
        {
          group: { actor },
          ...(url.pathname.endsWith('/cost')
            ? { cost: { amount: '49.000001', currency: 'USD' } }
            : {
                usage: {
                  uncached_input_tokens: 100,
                  cache_read_input_tokens: 50,
                  cache_creation: {
                    ephemeral_1h_input_tokens: 3,
                    ephemeral_5m_input_tokens: 2,
                  },
                  output_tokens: 12,
                },
              }),
        },
      ]);
    }),
  );
  const r = await fetchNativeReport('claude', '', 'fixture', day);
  expect(r.people[0]).toEqual({
    person: 'member@test.example',
    input: 155,
    cached: 50,
    output: 12,
    usd: '0.49000001',
    credits: null,
  });
  expect(r.summary?.usd).toBe('0.49000001');
});
it('rejects partial or looping reports', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response([], 'again')),
  );
  await expect(
    fetchNativeReport('chatgpt', 'workspace', 'fixture', day),
  ).rejects.toThrow('Incomplete');
});
it('links one owner workspace, exchanges a single-use PKCE code, reads the report and revokes access', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response([first])),
  );
  const set = (id: string) => tenantCredentials(id);
  const write = (id: string) =>
    request(app)
      .put(base + '/spaces/' + spaceId + '/chatgpt')
      .set('Authorization', set(id))
      .send({ key: 'fixture-credential', externalId: 'workspace' });
  expect((await write(outsider)).status).toBe(403);
  expect((await write(owner)).status).toBe(204);
  const stored = await prisma.nativeSource.findFirstOrThrow({
    where: { spaceId },
  });
  expect(stored.encryptedKey).not.toContain('fixture');
  const callback = 'https://claude.ai/api/mcp/auth_callback';
  const reg = await request(app)
    .post(base + '/register')
    .send({ redirect_uris: [callback] });
  expect(reg.status).toBe(201);
  const verifier = 'A'.repeat(64),
    args = {
      client_id: reg.body.client_id,
      redirect_uri: callback,
      response_type: 'code',
      state: 'abc',
      scope: 'reports.read',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    };
  expect(
    (
      await request(app)
        .get(base + '/authorize')
        .query(args)
    ).status,
  ).toBe(303);
  const consent = (id: string) =>
    request(app)
      .post(base + '/consent')
      .set('Authorization', set(id))
      .send({ spaceId, request: args });
  expect((await consent(outsider)).status).toBe(403);
  const code = new URL((await consent(owner)).body.redirect).searchParams.get(
    'code',
  );
  const exchange = (v: string) =>
    request(app)
      .post(base + '/token')
      .type('form')
      .send({
        client_id: reg.body.client_id,
        grant_type: 'authorization_code',
        redirect_uri: callback,
        code_verifier: v,
        code,
      });
  expect((await exchange('B'.repeat(64))).status).toBe(400);
  const minted = await exchange(verifier);
  expect(minted.status).toBe(200);
  expect((await exchange(verifier)).status).toBe(400);
  const tool = () =>
    request(app)
      .post(base + '/mcp')
      .set('Authorization', 'Bearer ' + minted.body.access_token)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'get_native_usage_report',
          arguments: { provider: 'chatgpt', day },
        },
      });
  const result = await tool();
  expect(JSON.parse(result.body.result.content[0].text).summary.input).toBe(12);
  expect(
    (
      await request(app)
        .delete(base + '/spaces/' + spaceId + '/grants')
        .set('Authorization', set(owner))
    ).status,
  ).toBe(204);
  expect((await tool()).status).toBe(401);
});
