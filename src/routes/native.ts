import { Router, Response, NextFunction } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { exchangeTool, previewExchange } from '../services/exchangePreview';
import { prisma } from '../db';
import {
  requireUserAuth,
  UserAuthenticatedRequest,
} from '../middleware/authMiddleware';
import { encryptString } from '../utils/crypto';
import {
  fetchNativeReport,
  nativeProvider,
  reportDay,
  ReportError,
  workspaceReport,
  yesterday,
} from '../services/nativeReports';

export const native = Router();
export const issuer =
  process.env.NATIVE_PUBLIC_ORIGIN ||
  'https://backend-capstone-llm-metering-pied.vercel.app';
const prefix = '/api/v1/native',
  resource = issuer + prefix + '/mcp',
  scope = 'reports.read';
const authMetadata = {
  issuer,
  authorization_endpoint: issuer + prefix + '/authorize',
  token_endpoint: issuer + prefix + '/token',
  registration_endpoint: issuer + prefix + '/register',
  scopes_supported: [scope],
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code'],
  token_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  authorization_response_iss_parameter_supported: true,
};
const protectedMetadata = {
  resource,
  authorization_servers: [issuer],
  scopes_supported: [scope],
  bearer_methods_supported: ['header'],
};
export const nativeDiscovery = Router();
nativeDiscovery.get('/oauth-authorization-server', (_req, res) =>
  res.json(authMetadata),
);
nativeDiscovery.get(
  ['/oauth-protected-resource/api/v1/native/mcp', '/oauth-protected-resource'],
  (_req, res) => res.json(protectedMetadata),
);

type Handler = (
  req: UserAuthenticatedRequest,
  res: Response,
) => Promise<unknown>;
const route =
  (fn: Handler) =>
  (req: UserAuthenticatedRequest, res: Response, next: NextFunction) =>
    fn(req, res).catch((e) => {
      if (e instanceof z.ZodError)
        return res
          .status(400)
          .json({ message: 'Invalid request fields or reporting date.' });
      if (e instanceof ReportError)
        return res.status(e.status).json({ message: e.message });
      next(e);
    });
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const callback = z
  .string()
  .refine(
    (s) =>
      s === 'https://chatgpt.com/connector_platform_oauth_redirect' ||
      /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(s) ||
      s === 'https://claude.ai/api/mcp/auth_callback',
  );
const clientId = (redirect: string) => 'meter-' + hash(redirect);
const oauth = z
  .object({
    client_id: z.string(),
    redirect_uri: callback,
    response_type: z.literal('code'),
    code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    code_challenge_method: z.literal('S256'),
    resource: z.literal(resource).optional(),
    scope: z.literal(scope).optional(),
    state: z.string().min(1).max(2048),
  })
  .refine((v) => v.client_id === clientId(v.redirect_uri));
native.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
native.post(
  '/register',
  route(async (req, res) => {
    const v = z
      .object({
        redirect_uris: z.array(callback).length(1),
        token_endpoint_auth_method: z.literal('none').optional(),
      })
      .parse(req.body);
    const redirect = v.redirect_uris[0];
    res
      .status(201)
      .json({
        client_id: clientId(redirect),
        redirect_uris: [redirect],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code'],
        response_types: ['code'],
      });
  }),
);
native.get(
  '/authorize',
  route(async (req, res) => {
    const args = oauth.parse(req.query);
    res.redirect(
      303,
      issuer +
        '/?' +
        new URLSearchParams({ native_consent: '1', ...args }).toString(),
    );
  }),
);
async function owner(spaceId: string, userId: string) {
  if (
    !(await prisma.workSpace.findFirst({
      where: { id: spaceId, ownerId: userId },
      select: { id: true },
    }))
  )
    throw new ReportError('Workspace owner access required.', 403);
}
native.post(
  '/consent',
  requireUserAuth,
  route(async (req, res) => {
    const spaceId = z.string().max(150).parse(req.body.spaceId),
      args = oauth.parse(req.body.request);
    const ownerId = req.user!.userId;
    await owner(spaceId, ownerId);
    const code = randomBytes(32).toString('base64url');
    await prisma.$transaction([
      prisma.nativeGrant.deleteMany({
        where: { spaceId, expiresAt: { lt: new Date() } },
      }),
      prisma.nativeGrant.create({
        data: {
          spaceId,
          ownerId,
          callback: args.redirect_uri,
          challenge: args.code_challenge,
          codeHash: hash(code),
          expiresAt: new Date(Date.now() + 180000),
        },
      }),
    ]);
    const dest = new URL(args.redirect_uri);
    dest.search = new URLSearchParams({
      code,
      state: args.state,
      iss: issuer,
    }).toString();
    res.json({ redirect: dest.href });
  }),
);
native.post(
  '/token',
  route(async (req, res) => {
    const v = z
      .object({
        grant_type: z.literal('authorization_code'),
        client_id: z.string(),
        redirect_uri: callback,
        resource: z.literal(resource).optional(),
        code: z.string().max(100),
        code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
      })
      .parse(req.body);
    if (v.client_id !== clientId(v.redirect_uri))
      return res.status(400).json({ error: 'invalid_client' });
    const token = randomBytes(32).toString('base64url');
    const result = await prisma.nativeGrant.updateMany({
      where: {
        codeHash: hash(v.code),
        OR:[{tokenHash:null},{tokenHash:{isSet:false}}],
        expiresAt: { gt: new Date() },
        callback: v.redirect_uri,
        challenge: createHash('sha256')
          .update(v.code_verifier)
          .digest('base64url'),
      },
      data: {
        tokenHash: hash(token),
        expiresAt: new Date(Date.now() + 86400_000 * 7),
      },
    });
    if (!result.count) return res.status(400).json({ error: 'invalid_grant' });
    res.json({
      access_token: token,
      token_type: 'Bearer',
      expires_in: 604800,
      scope,
    });
  }),
);

const reportTool = {
  name: 'get_native_usage_report',
  description:
    'Read the connected workspace’s provider-reported usage for one completed UTC day. Values cover eligible workspace activity. Missing metrics are unavailable. USD is provider usage spend, not an invoice.',
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: true,
  },
  inputSchema: {
    type: 'object',
    properties: {
      provider: { type: 'string', enum: ['chatgpt', 'claude'] },
      day: {
        type: 'string',
        description: 'YYYY-MM-DD; defaults to yesterday UTC.',
      },
      offset: {
        type: 'integer',
        minimum: 0,
        description: 'Start of the next page of people.',
      },
    },
    required: ['provider'],
    additionalProperties: false,
  },
};
native.get('/mcp', (_req, res) => res.set('Allow', 'POST').sendStatus(405));
native.post(
  '/mcp',
  route(async (req, res) => {
    const body = req.body;
    if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string')
      return res
        .status(400)
        .json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Invalid request' },
        });
    const { id, method, params } = body;
    if (id === undefined && method.startsWith('notifications/'))
      return res.sendStatus(202);
    const result = (data: unknown) =>
      res.json({ jsonrpc: '2.0', id, result: data });
    if (method === 'initialize') {
      const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];
      return result({
        protocolVersion: versions.includes(params?.protocolVersion)
          ? params.protocolVersion
          : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'LLM Meter native reports', version: '1.0.0' },
      });
    }
    if (method === 'ping') return result({});
    const schemes = [{ type: 'oauth2', scopes: [scope] }];
    if (method === 'tools/list')
      return result({
        tools: [
          {
            ...reportTool,
            securitySchemes: schemes,
            _meta: { securitySchemes: schemes },
          },
          { ...exchangeTool, _meta: {securitySchemes: exchangeTool.securitySchemes} },
        ],
      });
    if (method === 'tools/call' && params?.name === exchangeTool.name)
      return result(await previewExchange(params.arguments, issuer));
    if (method !== 'tools/call' || params?.name !== reportTool.name)
      return res.json({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: 'Unknown method or tool' },
      });
    const token = req
      .get('authorization')
      ?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1];
    const grant =
      token &&
      (await prisma.nativeGrant.findUnique({
        where: { tokenHash: hash(token) },
        include: { space: { select: { ownerId: true } } },
      }));
    if (
      !grant ||
      grant.expiresAt <= new Date() ||
      grant.ownerId !== grant.space.ownerId
    ) {
      const challenge =
        'Bearer resource_metadata="' +
        issuer +
        '/.well-known/oauth-protected-resource/api/v1/native/mcp", scope="' +
        scope +
        '"';
      return res
        .set('WWW-Authenticate', challenge)
        .status(401)
        .json({
          jsonrpc: '2.0',
          id,
          error: { code: -32001, message: 'Connect your LLM Meter account' },
        });
    }
    const args = z
      .object({
        provider: nativeProvider,
        day: reportDay.default(yesterday),
        offset: z.number().int().nonnegative().default(0),
      })
      .strict()
      .safeParse(params.arguments);
    if (!args.success)
      return res.json({
        jsonrpc: '2.0',
        id,
        error: {
          code: -32602,
          message: 'Choose a provider and a completed UTC date.',
        },
      });
    try {
      const { provider, day, offset } = args.data;
      const report = await workspaceReport(grant.spaceId, provider, day);
      const data = {
        ...report,
        people: report.people.slice(offset, offset + 50),
        nextOffset: report.people.length > offset + 50 ? offset + 50 : null,
      };
      return result({
        content: [{ type: 'text', text: JSON.stringify(data) }],
      });
    } catch (e) {
      if (!(e instanceof ReportError)) throw e;
      return result({
        isError: true,
        content: [{ type: 'text', text: e.message }],
      });
    }
  }),
);

native.use(
  '/spaces/:space',
  requireUserAuth,
  (req: UserAuthenticatedRequest, res, next) => {
    owner(req.params.space, req.user!.userId)
      .then(() => next())
      .catch((e) =>
        e instanceof ReportError
          ? res.status(e.status).json({ message: e.message })
          : next(e),
      );
  },
);
native.get(
  '/spaces/:space',
  route(async (req, res) => {
    res.json(
      await prisma.nativeSource.findMany({
        where: { spaceId: req.params.space },
        select: { provider: true },
      }),
    );
  }),
);
native.put(
  '/spaces/:space/:provider',
  route(async (req, res) => {
    const spaceId = req.params.space,
      provider = nativeProvider.parse(req.params.provider);
    const { key, externalId } = z
      .object({
        key: z.string().trim().min(8).max(2048),
        externalId: z.string().trim().max(100).default(''),
      })
      .strict()
      .parse(req.body);
    let encryptedKey: string;
    try {
      encryptedKey = encryptString(key);
    } catch {
      throw new ReportError(
        'The deployment owner must configure ENCRYPTION_KEY before connecting provider credentials.',
        503,
      );
    }
    await fetchNativeReport(provider, externalId, key, yesterday());
    await prisma.nativeSource.upsert({
      where: { spaceId_provider: { spaceId, provider } },
      create: { spaceId, provider, externalId, encryptedKey },
      update: { externalId, encryptedKey },
    });
    res.sendStatus(204);
  }),
);
native.delete(
  '/spaces/:space/grants',
  route(async (req, res) => {
    await prisma.nativeGrant.deleteMany({
      where: { spaceId: req.params.space },
    });
    res.sendStatus(204);
  }),
);
native.delete(
  '/spaces/:space/:provider',
  route(async (req, res) => {
    await prisma.nativeSource.deleteMany({
      where: {
        spaceId: req.params.space,
        provider: nativeProvider.parse(req.params.provider),
      },
    });
    res.sendStatus(204);
  }),
);
native.get(
  '/spaces/:space/:provider',
  route(async (req, res) => {
    res.json(
      await workspaceReport(
        req.params.space,
        nativeProvider.parse(req.params.provider),
        reportDay.parse(req.query.day),
      ),
    );
  }),
);
