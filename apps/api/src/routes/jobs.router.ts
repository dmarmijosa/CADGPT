import { Router } from 'express';
import { boxSchema } from '../domain/schemas.js';
import { wrap, type AuthFn } from '../http.js';
import type { Store } from '../store.js';

export interface JobsRouterOptions {
  auth: AuthFn;
}

export function jobsRouter(store: Store, opts: JobsRouterOptions): Router {
  const router = Router();

  router.get(
    '/api/jobs',
    wrap(async (req, res) => {
      const owner = await opts.auth(req.headers.authorization);
      res.json(store.jobs(owner));
    }),
  );

  router.post(
    '/api/jobs',
    wrap(async (req, res) => {
      const owner = await opts.auth(req.headers.authorization, 'cad:write');
      const body = boxSchema.parse(req.body);
      res.status(201).json(store.enqueue(owner, body));
    }),
  );

  return router;
}
