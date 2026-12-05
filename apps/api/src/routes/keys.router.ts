import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { API_KEY_SCOPES } from '../domain/schemas.js';
import { wrap, type AuthFn } from '../http.js';
import type { Store } from '../store.js';

export const createApiKeySchema = z
  .object({
    name: z.string().min(1).max(60),
    scopes: z.array(z.enum(API_KEY_SCOPES)).optional(),
  })
  .strict();

export interface KeysRouterOptions {
  auth: AuthFn;
}

/**
 * Key management (dashboard/user session routes): OIDC-only, like every
 * other `/api/*` route. `authAny` (which also accepts an API key) is wired
 * only into `/mcp`, so an API key can never manage other API keys.
 */
export function keysRouter(store: Store, opts: KeysRouterOptions): Router {
  const router = Router();

  router.post(
    '/api/keys',
    rateLimit({ windowMs: 60000, limit: 10 }),
    wrap(async (req, res) => {
      const owner = await opts.auth(req.headers.authorization, 'cad:write');
      const body = createApiKeySchema.parse(req.body);
      res.status(201).json(store.createApiKey(owner, body.name, body.scopes ?? []));
    }),
  );

  router.get(
    '/api/keys',
    wrap(async (req, res) => {
      const owner = await opts.auth(req.headers.authorization);
      res.json(store.listApiKeys(owner));
    }),
  );

  router.delete(
    '/api/keys/:id',
    wrap(async (req, res) => {
      const owner = await opts.auth(req.headers.authorization, 'cad:write');
      const id = z.uuid().parse(req.params.id);
      res.json(store.revokeApiKey(owner, id));
    }),
  );

  return router;
}
