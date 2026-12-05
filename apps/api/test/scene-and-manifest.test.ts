import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { capScene, parseJobResult } from '../src/mcp/scene.js';
import { loadProjectManifest, projectManifestSchema } from '../src/workspace.js';
import { DomainError } from '../src/domain/errors.js';
import { registerGuidance, SERVER_INSTRUCTIONS } from '../src/guidance.js';

test('parseJobResult returns plain message for non-JSON or non-object payloads', () => {
  assert.deepEqual(parseJobResult('Box created'), { message: 'Box created' });
  assert.deepEqual(parseJobResult('[1,2,3]'), { message: '[1,2,3]' });
  assert.deepEqual(parseJobResult(JSON.stringify({ message: 'Done' })), { message: 'Done' });
});

test('capScene drops malformed entries and enforces the 12 kB cap', () => {
  const validEntry = {
    name: 'Box1',
    label: 'Main Housing',
    type: 'Part::Box',
    bbox: [0, 0, 0, 10, 20, 30],
    volume: 6000,
  };
  const malformedEntry = {
    name: 'Evil',
    label: 'Injected',
    type: 'Part::Box',
    bbox: [0, 0, 0, 1, 1, 1],
    volume: 1,
    extra: 'not allowed',
  };

  const mixed = capScene([validEntry, malformedEntry]);
  assert.equal(mixed.scene.length, 1);
  assert.equal(mixed.truncated, true);

  const many = Array.from({ length: 200 }, (_, i) => ({
    ...validEntry,
    name: `Obj_${i}`,
    label: `Object number ${i} with padding text`,
  }));
  const parsed = parseJobResult(JSON.stringify({ message: 'Scene read', scene: many }));
  assert.equal(parsed.message, 'Scene read');
  assert.equal(parsed.truncated, true);
  assert.ok((parsed.scene?.length ?? 0) > 0 && (parsed.scene?.length ?? 0) < 200);
});

test('loadProjectManifest validates project.json with strict Zod schema', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cadgpt-manifest-'));
  try {
    // Missing required field
    writeFileSync(join(dir, 'project.json'), JSON.stringify({ name: 'Incomplete' }), 'utf8');
    await assert.rejects(
      () => loadProjectManifest(dir),
      (err: unknown) =>
        err instanceof DomainError && err.status === 400 && /projectId/.test(err.message),
    );

    // Invalid inventory asset (bad sha256)
    writeFileSync(
      join(dir, 'project.json'),
      JSON.stringify({
        projectId: 'proj-1',
        name: 'Test Project',
        primaryEngine: 'FreeCAD',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        version: '1.0.0',
        inventory: [
          {
            relativePath: 'cad/part.FCStd',
            category: 'cad',
            size: 128,
            sha256: 'not-a-sha256',
            lastModified: 1700000000000,
            magicVerified: true,
            integrityVerified: true,
          },
        ],
      }),
      'utf8',
    );
    await assert.rejects(
      () => loadProjectManifest(dir),
      (err: unknown) =>
        err instanceof DomainError && err.status === 400 && /sha256/.test(err.message),
    );

    // Valid manifest parses cleanly
    const valid = {
      projectId: 'proj-1',
      name: 'Test Project',
      primaryEngine: 'SolidWorks' as const,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      version: '1.0.0',
      inventory: [
        {
          relativePath: 'cad/part.SLDPRT',
          category: 'cad' as const,
          size: 128,
          sha256: 'a'.repeat(64),
          lastModified: 1700000000000,
          magicVerified: true,
          integrityVerified: true,
        },
      ],
    };
    assert.equal(projectManifestSchema.safeParse(valid).success, true);
    writeFileSync(join(dir, 'project.json'), JSON.stringify(valid), 'utf8');
    const loaded = await loadProjectManifest(dir);
    assert.equal(loaded.primaryEngine, 'SolidWorks');
    assert.equal(loaded.inventory.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('design_brief prompt accepts civil, product, and organic domains', async () => {
  const server = new McpServer(
    { name: 'cadgpt-test', version: '0.0.0' },
    { instructions: SERVER_INSTRUCTIONS },
  );
  registerGuidance(server);
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  for (const domain of ['civil', 'product', 'organic'] as const) {
    const prompt = await client.getPrompt({
      name: 'design_brief',
      arguments: { goal: `Design a ${domain} asset`, domain },
    });
    const text = (prompt.messages[0].content as { text: string }).text;
    assert.ok(text.includes(`Domain: ${domain}`));
  }

  await client.close();
  await server.close();
});
