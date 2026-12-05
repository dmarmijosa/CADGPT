import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { Store, DomainError } from '../src/store.js';
import { createErrorHandler } from '../src/http.js';
import { pairingsRouter } from '../src/routes/pairings.router.js';
import { devicesRouter } from '../src/routes/devices.router.js';
import { keysRouter } from '../src/routes/keys.router.js';
import { jobsRouter } from '../src/routes/jobs.router.js';
import { agentRouter } from '../src/routes/agent.router.js';

const ORIGIN = 'https://cad.example.test';
const SAMPLE_CAD = {
  id: 'freecad-1',
  name: 'FreeCAD' as const,
  path: '/usr/bin/freecadcmd',
  version: '1.0.0',
  executable: true,
};

function createTestServer(store: Store) {
  const auth = async (header: string | undefined, scope = 'cad:read'): Promise<string> => {
    if (!header?.startsWith('Bearer ')) throw new DomainError(401, 'Bearer token required.');
    const token = header.slice(7);
    if (token === 'readonly-token') {
      if (scope !== 'cad:read') throw new DomainError(403, 'Required scope missing.');
      return 'owner-a';
    }
    if (token === 'owner-a-token') return 'owner-a';
    throw new DomainError(401, 'Access token is invalid or expired.');
  };

  const app = express();
  app.use(express.json());
  app.use(pairingsRouter(store, { auth, publicOrigin: ORIGIN }));
  app.use(devicesRouter(store, { auth }));
  app.use(keysRouter(store, { auth }));
  app.use(jobsRouter(store, { auth }));
  app.use(agentRouter(store));
  app.get('/api/crash', () => {
    throw new Error('sensitive internal stack detail');
  });
  app.use(createErrorHandler(ORIGIN));
  return app;
}

async function withServer(store: Store, fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = createTestServer(store);
  const server = app.listen(0);
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('pairings, devices, jobs, and agent routers enforce strict Zod validation and complete full lifecycle', async () => {
  const store = new Store(':memory:');
  await withServer(store, async (base) => {
    // 1. Begin pairing rejects extra keys
    const badBegin = await fetch(`${base}/api/pairings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Workstation', cads: [SAMPLE_CAD], extra: true }),
    });
    assert.equal(badBegin.status, 400);
    const badBeginBody = (await badBegin.json()) as { error: string };
    assert.match(badBeginBody.error, /Unrecognized key/i);

    // 2. Begin pairing succeeds
    const beginRes = await fetch(`${base}/api/pairings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Workstation', cads: [SAMPLE_CAD] }),
    });
    assert.equal(beginRes.status, 200);
    const pairing = (await beginRes.json()) as {
      deviceSecret: string;
      userCode: string;
      verificationUri: string;
    };
    assert.equal(pairing.verificationUri, `${ORIGIN}/pair`);

    // 3. Poll pairing rejects missing/extra fields with 400 (never 500)
    const emptyPoll = await fetch(`${base}/api/pairings/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(emptyPoll.status, 400);
    const emptyPollBody = (await emptyPoll.json()) as { error: string };
    assert.match(emptyPollBody.error, /deviceSecret/);

    const extraPoll = await fetch(`${base}/api/pairings/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceSecret: pairing.deviceSecret, injected: 1 }),
    });
    assert.equal(extraPoll.status, 400);

    // 4. Approve pairing requires cad:write and rejects extra keys
    const badApprove = await fetch(`${base}/api/pairings/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner-a-token',
      },
      body: JSON.stringify({ userCode: pairing.userCode, extra: 'nope' }),
    });
    assert.equal(badApprove.status, 400);

    const approveRes = await fetch(`${base}/api/pairings/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner-a-token',
      },
      body: JSON.stringify({ userCode: pairing.userCode }),
    });
    assert.equal(approveRes.status, 200);

    // 5. Poll pairing now returns device credential
    const pollRes = await fetch(`${base}/api/pairings/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceSecret: pairing.deviceSecret }),
    });
    assert.equal(pollRes.status, 200);
    const polled = (await pollRes.json()) as {
      pending: boolean;
      deviceId: string;
      credential: string;
    };
    assert.equal(polled.pending, false);

    // 6. Agent poll rejects extra body fields and missing Bearer (with WWW-Authenticate)
    const unauthAgentPoll = await fetch(`${base}/api/agent/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cads: [SAMPLE_CAD] }),
    });
    assert.equal(unauthAgentPoll.status, 401);
    assert.match(
      unauthAgentPoll.headers.get('www-authenticate') ?? '',
      /resource_metadata="https:\/\/cad\.example\.test\/\.well-known\/oauth-protected-resource\/mcp"/,
    );

    const extraAgentPoll = await fetch(`${base}/api/agent/poll`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${polled.credential}`,
      },
      body: JSON.stringify({ cads: [SAMPLE_CAD], evil: true }),
    });
    assert.equal(extraAgentPoll.status, 400);

    // Valid agent poll brings device online
    const onlineRes = await fetch(`${base}/api/agent/poll`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${polled.credential}`,
      },
      body: JSON.stringify({ cads: [SAMPLE_CAD] }),
    });
    assert.equal(onlineRes.status, 200);

    // 7. Enqueue job via POST /api/jobs & claim via agent poll & complete via results
    const jobRes = await fetch(`${base}/api/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner-a-token',
      },
      body: JSON.stringify({
        deviceId: polled.deviceId,
        cadId: SAMPLE_CAD.id,
        length: 20,
        width: 10,
        height: 5,
        confirmed: true,
      }),
    });
    assert.equal(jobRes.status, 201);
    const { id: jobId } = (await jobRes.json()) as { id: string };

    const claimRes = await fetch(`${base}/api/agent/poll`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${polled.credential}`,
      },
      body: JSON.stringify({ cads: [SAMPLE_CAD] }),
    });
    assert.equal(claimRes.status, 200);
    const claimed = (await claimRes.json()) as { job: { id: string } | null };
    assert.equal(claimed.job?.id, jobId);

    const completeRes = await fetch(`${base}/api/agent/results/${jobId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${polled.credential}`,
      },
      body: JSON.stringify({ ok: true, result: 'Created box' }),
    });
    assert.equal(completeRes.status, 200);

    // 8. List jobs & devices, and reject invalid UUID on DELETE /api/devices/:id
    const jobsListRes = await fetch(`${base}/api/jobs`, {
      headers: { Authorization: 'Bearer owner-a-token' },
    });
    assert.equal(jobsListRes.status, 200);
    const jobsList = (await jobsListRes.json()) as Array<{ id: string; status: string }>;
    assert.equal(jobsList[0].id, jobId);
    assert.equal(jobsList[0].status, 'succeeded');

    const badDelete = await fetch(`${base}/api/devices/not-a-uuid`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner-a-token' },
    });
    assert.equal(badDelete.status, 400);
  });
});

test('keys router validates payloads strictly and error handler masks unexpected 500s', async () => {
  const store = new Store(':memory:');
  await withServer(store, async (base) => {
    const createRes = await fetch(`${base}/api/keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner-a-token',
      },
      body: JSON.stringify({ name: 'CI Key', scopes: ['cad:read'] }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { id: string; key: string };
    assert.ok(created.key.startsWith('cad_'));

    const listRes = await fetch(`${base}/api/keys`, {
      headers: { Authorization: 'Bearer owner-a-token' },
    });
    assert.equal(listRes.status, 200);
    const keys = (await listRes.json()) as Array<{ id: string }>;
    assert.equal(keys.length, 1);
    assert.equal(keys[0].id, created.id);

    const revokeRes = await fetch(`${base}/api/keys/${created.id}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer owner-a-token' },
    });
    assert.equal(revokeRes.status, 200);

    // Unexpected 500 errors must not leak internal error messages
    const crashRes = await fetch(`${base}/api/crash`);
    assert.equal(crashRes.status, 500);
    const crashBody = (await crashRes.json()) as { error: string };
    assert.equal(crashBody.error, 'Internal server error.');
  });
});
