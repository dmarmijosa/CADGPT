import { Router } from 'express';
import { z } from 'zod';
import { wrap, type AuthFn } from '../http.js';
import type { Store } from '../store.js';

export interface DevicesRouterOptions {
  auth: AuthFn;
}

export function devicesRouter(store: Store, opts: DevicesRouterOptions): Router {
  const router = Router();

  router.get(
    '/api/devices',
    wrap(async (req, res) => {
      const owner = await opts.auth(req.headers.authorization);
      res.json(store.devices(owner));
    }),
  );

  router.delete(
    '/api/devices/:id',
    wrap(async (req, res) => {
      const owner = await opts.auth(req.headers.authorization, 'cad:write');
      const id = z.uuid().parse(req.params.id);
      res.json(store.revoke(owner, id));
    }),
  );

  return router;
}
