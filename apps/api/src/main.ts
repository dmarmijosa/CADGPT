import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import express, { type Request, type Response } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Store } from './store.js';
import { rootsRouter } from './roots.js';
import { meshRouter } from './mesh.js';
import { accountRouter } from './account.js';
import { KeycloakAdminService } from './keycloak.js';
import { registerTools } from './tools.js';
import { registerGuidance, SERVER_INSTRUCTIONS } from './guidance.js';
import { authenticator, combinedAuthenticator } from './auth.js';
import { browserSecurityPolicy } from './security.js';
import { envs } from './config/envs.js';
import { createErrorHandler, wrap } from './http.js';
import { pairingsRouter } from './routes/pairings.router.js';
import { devicesRouter } from './routes/devices.router.js';
import { keysRouter } from './routes/keys.router.js';
import { jobsRouter } from './routes/jobs.router.js';
import { agentRouter } from './routes/agent.router.js';
import { APP_VERSION, SERVER_NAME } from './version.js';

@Module({})
class AppModule {}

const origin = envs.publicOrigin;
const issuer = envs.oidcIssuer;
for (const address of [origin, issuer]) {
  const u = new URL(address);
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
    throw new Error('Non-loopback URLs require HTTPS.');
}

const auth = authenticator(
  issuer,
  envs.oidcAudience,
  envs.oidcJwksUrl ?? issuer + '/protocol/openid-connect/certs',
);
const data = envs.dataDir ?? resolve('../../data');
mkdirSync(data, { recursive: true, mode: 0o700 });
mkdirSync(resolve(data, 'meshes'), { recursive: true, mode: 0o700 });

const store = new Store(resolve(data, 'cadgpt.db'));
const keycloak = new KeycloakAdminService({
  baseUrl: envs.keycloakBaseUrl ?? issuer.replace(/\/realms\/[^/]+$/, ''),
  realm: envs.keycloakRealm ?? issuer.split('/realms/')[1] ?? 'cadgpt',
  clientId: envs.keycloakAdminClientId,
  clientSecret: envs.keycloakAdminClientSecret,
  username: envs.keycloakAdminUsername,
  password: envs.keycloakAdminPassword,
});
// Complementary MCP auth (/mcp only — REST routes stay OIDC-only via `auth`).
const authAny = combinedAuthenticator(auth, (key, scope) => store.verifyApiKey(key, scope));

const app = await NestFactory.create(AppModule, { bodyParser: false });
const http = app.getHttpAdapter().getInstance();
http.disable('x-powered-by');
http.use(helmet({ contentSecurityPolicy: browserSecurityPolicy(issuer) }));
http.use(express.json({ limit: '32kb' }));
http.use(
  rateLimit({ windowMs: 60000, limit: 180, standardHeaders: 'draft-8', legacyHeaders: false }),
);

http.get('/api/config', (_: Request, r: Response) =>
  r.json({
    issuer,
    clientId: 'cadgpt-web',
    // `profile` is intentionally omitted: the realm defines only the cad:* client
    // scopes (not the stock profile/email scopes), so requesting `profile` makes
    // Keycloak reject the whole authorize request with invalid_scope. The app
    // needs none of it — the owner is derived from `sub` and loadUserInfo is off.
    scopes: 'openid cad:read cad:write',
    publicOrigin: origin,
  }),
);
http.get('/api/health', (_: Request, r: Response) =>
  r.json({ status: 'ok', version: APP_VERSION }),
);

http.use(pairingsRouter(store, { auth, publicOrigin: origin }));
http.use(devicesRouter(store, { auth }));
http.use(keysRouter(store, { auth }));
http.use(jobsRouter(store, { auth }));
http.use(agentRouter(store));
// Allowed roots management (OIDC-only, NOT authAny):
// POST /api/devices/:deviceId/roots, GET /api/devices/:deviceId/roots, DELETE /api/roots/:id
http.use(rootsRouter(store, { auth }));
http.use(meshRouter(store, { dataDir: data, auth }));
http.use(accountRouter(store, { dataDir: data, auth, keycloak }));

const metadata = {
  resource: origin + '/mcp',
  authorization_servers: [issuer],
  scopes_supported: ['cad:read', 'cad:write'],
  bearer_methods_supported: ['header'],
};
http.get(
  ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'],
  (_: Request, r: Response) => r.json(metadata),
);

http.post(
  '/mcp',
  wrap(async (q, r) => {
    const owner = await authAny(q.headers.authorization);
    const server = new McpServer(
      { name: SERVER_NAME, version: APP_VERSION },
      { instructions: SERVER_INSTRUCTIONS },
    );
    registerTools(server, store, owner, () => authAny(q.headers.authorization, 'cad:write'));
    registerGuidance(server);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    r.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(q, r, q.body);
  }),
);
http.all('/mcp', (_: Request, r: Response) =>
  r.status(405).json({ error: 'Use POST for stateless MCP.' }),
);

http.use('/api', (_: Request, r: Response) => r.status(404).json({ error: 'Not found' }));
const web = resolve('../web/dist/web/browser');
http.use(express.static(web));
http.get('/{*path}', (_: Request, r: Response) => r.sendFile(resolve(web, 'index.html')));
http.use(createErrorHandler(origin));

await app.listen(envs.port, envs.host);
