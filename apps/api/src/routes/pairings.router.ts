import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { cadSchema } from '../domain/schemas.js';
import { wrap, type AuthFn } from '../http.js';
import type { Store } from '../store.js';

export const beginPairingSchema = z
  .object({
    name: z.string().min(1).max(80),
    cads: z.array(cadSchema).max(30),
  })
  .strict();

export const pollPairingSchema = z
  .object({
    deviceSecret: z.string().min(40).max(100),
  })
  .strict();

export const approvePairingSchema = z
  .object({
    userCode: z.string().regex(/^[A-Fa-f0-9]{12}$/),
  })
  .strict();

export interface PairingsRouterOptions {
  auth: AuthFn;
  publicOrigin: string;
}

export function pairingsRouter(store: Store, opts: PairingsRouterOptions): Router {
  const router = Router();

  router.post(
    '/api/pairings',
    rateLimit({ windowMs: 60000, limit: 5 }),
    wrap((req, res) => {
      const body = beginPairingSchema.parse(req.body);
      res.json({
        ...store.begin(body.name, body.cads),
        verificationUri: `${opts.publicOrigin}/pair`,
      });
    }),
  );

  router.post(
    '/api/pairings/poll',
    wrap((req, res) => {
      const body = pollPairingSchema.parse(req.body);
      res.json(store.poll(body.deviceSecret));
    }),
  );

  router.post(
    '/api/pairings/approve',
    rateLimit({ windowMs: 60000, limit: 10 }),
    wrap(async (req, res) => {
      const owner = await opts.auth(req.headers.authorization, 'cad:write');
      const body = approvePairingSchema.parse(req.body);
      res.json(store.approve(owner, body.userCode));
    }),
  );

  return router;
}
