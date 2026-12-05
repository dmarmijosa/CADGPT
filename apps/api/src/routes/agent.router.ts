import { Router } from 'express';
import { z } from 'zod';
import { isValidPathShape } from '../domain/paths.js';
import { cadSchema } from '../domain/schemas.js';
import { extractDeviceToken, wrap } from '../http.js';
import type { Store } from '../store.js';

export const agentPollSchema = z
  .object({
    cads: z.array(cadSchema).max(30),
  })
  .strict();

// 16000 accommodates the JSON-wrapped `{ message, scene }` contract
// (scene capped at ~12 kB) while staying inside the 32 kb JSON body cap.
export const agentResultSchema = z
  .object({
    ok: z.boolean(),
    result: z.string().max(16000),
    nativePath: z.string().min(1).max(1024).refine(isValidPathShape).optional(),
  })
  .strict();

export function agentRouter(store: Store): Router {
  const router = Router();

  router.post(
    '/api/agent/poll',
    wrap((req, res) => {
      const token = extractDeviceToken(req);
      const body = agentPollSchema.parse(req.body);
      res.json(store.heartbeat(token, body.cads));
    }),
  );

  router.post(
    '/api/agent/unpair',
    wrap((req, res) => {
      res.json(store.unpair(extractDeviceToken(req)));
    }),
  );

  router.post(
    '/api/agent/results/:id',
    wrap((req, res) => {
      const token = extractDeviceToken(req);
      const jobId = z.uuid().parse(req.params.id);
      const body = agentResultSchema.parse(req.body);
      res.json(store.complete(token, jobId, body.result, body.ok, body.nativePath));
    }),
  );

  return router;
}
